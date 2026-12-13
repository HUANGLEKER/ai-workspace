"""Neo4j-backed optional graph store for Enterprise Graph RAG."""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

from app.models.embedding import GraphEntity, GraphRelation
from app.models.rag import SourceDocument

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class GraphStoreConfig:
    """Neo4j graph store configuration."""

    enabled: bool = False
    uri: str = "bolt://localhost:7687"
    username: str = "neo4j"
    password: str = "neo4j-password"
    database: str = "neo4j"


def graph_records_to_sources(records: list[dict[str, Any]]) -> list[SourceDocument]:
    """Convert Neo4j query records into RAG SourceDocument objects."""
    sources: list[SourceDocument] = []
    for record in records:
        entity = str(record.get("entity") or "")
        target = str(record.get("target") or "")
        relation_type = str(record.get("relation_type") or "related_to")
        entities = [item for item in [entity, target] if item]
        sources.append(
            SourceDocument(
                document_id=str(record.get("document_id") or ""),
                file_name=str(record.get("file_name") or ""),
                content=str(record.get("content") or record.get("quote") or ""),
                score=float(record.get("score") or 0.0),
                chunk_id=str(record.get("chunk_id") or ""),
                page_no=record.get("page_no"),
                sheet_name=record.get("sheet_name"),
                section_title=record.get("section_title"),
                start_offset=record.get("start_offset"),
                end_offset=record.get("end_offset"),
                token_count=record.get("token_count"),
                quote=record.get("quote"),
                source_kind="graph",
                entities=entities,
                relations=[{"source": entity, "target": target, "relation_type": relation_type}] if entity and target else [],
            )
        )
    return sources


class Neo4jGraphStore:
    """Fail-open Neo4j adapter; disabled/missing driver behaves as a no-op."""

    def __init__(self, config: GraphStoreConfig):
        self.config = config
        self._driver = None
        if not config.enabled:
            return
        try:
            from neo4j import GraphDatabase  # type: ignore

            self._driver = GraphDatabase.driver(config.uri, auth=(config.username, config.password))
        except Exception as exc:  # noqa: BLE001 - optional infra must not break RAG.
            logger.warning("neo4j driver unavailable or connection init failed: %r", str(exc)[:200])
            self._driver = None

    @property
    def available(self) -> bool:
        """Whether graph DB operations can be attempted."""
        return self._driver is not None

    def close(self) -> None:
        """Close driver resources if initialized."""
        if self._driver is not None:
            self._driver.close()

    def upsert_document_graph(
        self,
        *,
        kb_id: str,
        document_id: str,
        file_name: str,
        content_version: int,
        operation_id: str,
        fencing_token: int,
        entities: list[GraphEntity],
        relations: list[GraphRelation],
    ) -> None:
        """Replace graph facts for a document."""
        if self._driver is None:
            return
        try:
            with self._driver.session(database=self.config.database) as session:
                session.execute_write(
                    self._delete_document_version,
                    kb_id,
                    document_id,
                    content_version,
                )
                for entity in entities:
                    session.execute_write(
                        self._upsert_entity,
                        kb_id,
                        document_id,
                        file_name,
                        content_version,
                        operation_id,
                        fencing_token,
                        entity,
                    )
                for relation in relations:
                    session.execute_write(
                        self._upsert_relation,
                        kb_id,
                        document_id,
                        file_name,
                        content_version,
                        operation_id,
                        fencing_token,
                        relation,
                    )
        except Exception as exc:  # noqa: BLE001 - graph indexing is best-effort.
            logger.warning("neo4j upsert failed for document %s: %r", document_id, str(exc)[:200])

    def search(
        self,
        kb_id: str,
        query: str,
        active_versions: dict[str, int],
        top_k: int = 5,
    ) -> list[SourceDocument]:
        """Search graph facts restricted to active document versions."""
        if self._driver is None or not active_versions:
            return []
        try:
            with self._driver.session(database=self.config.database) as session:
                rows = session.execute_read(
                    self._search,
                    kb_id,
                    query,
                    active_versions,
                    top_k,
                )
            return graph_records_to_sources(rows)
        except Exception as exc:  # noqa: BLE001 - graph recall must fail open.
            logger.warning("neo4j search failed for kb %s: %r", kb_id, str(exc)[:200])
            return []

    @staticmethod
    def _delete_document(tx, kb_id: str, document_id: str) -> None:
        tx.run(
            """
            MATCH (c:KBChunk {kb_id: $kb_id, document_id: $document_id})
            DETACH DELETE c
            WITH $kb_id AS kb_id, $document_id AS document_id
            OPTIONAL MATCH (r:KBRelation {kb_id: kb_id, document_id: document_id})
            DETACH DELETE r
            WITH kb_id
            OPTIONAL MATCH (e:KBEntity {kb_id: kb_id})
            WHERE NOT (()-[:MENTIONS]->(e))
            DETACH DELETE e
            """,
            kb_id=kb_id,
            document_id=document_id,
        )

    @staticmethod
    def _delete_kb(tx, kb_id: str) -> None:
        tx.run(
            """
            MATCH (n {kb_id: $kb_id})
            DETACH DELETE n
            """,
            kb_id=kb_id,
        )

    def delete_kb(self, kb_id: str) -> None:
        """Delete all graph nodes and edges belonging to a knowledge base."""
        if self._driver is None:
            return
        try:
            with self._driver.session(database=self.config.database) as session:
                session.execute_write(self._delete_kb, kb_id)
        except Exception as exc:  # noqa: BLE001 - optional graph cleanup must fail open.
            logger.warning("neo4j delete_kb failed for kb %s: %r", kb_id, str(exc)[:200])

    def delete_document_versions(
        self,
        *,
        kb_id: str,
        document_id: str,
        content_version: int | None,
    ) -> None:
        """Delete one document version, or all versions when version is None."""
        if self._driver is None:
            return
        try:
            with self._driver.session(database=self.config.database) as session:
                if content_version is None:
                    session.execute_write(
                        self._delete_document,
                        kb_id,
                        document_id,
                    )
                    return
                session.execute_write(
                    self._delete_document_version,
                    kb_id,
                    document_id,
                    content_version,
                )
        except Exception as exc:  # noqa: BLE001 - optional graph cleanup must fail open.
            logger.warning("neo4j delete_document_versions failed for document %s: %r", document_id, str(exc)[:200])

    @staticmethod
    def _delete_document_version(
        tx,
        kb_id: str,
        document_id: str,
        content_version: int,
    ) -> None:
        tx.run(
            """
            MATCH (c:KBChunk {
              kb_id: $kb_id,
              document_id: $document_id,
              content_version: $content_version
            })
            OPTIONAL MATCH (c)-[:ASSERTS]->(r:KBRelation)
            DETACH DELETE c, r
            WITH $kb_id AS kb_id
            OPTIONAL MATCH (e:KBEntity {kb_id: kb_id})
            WHERE NOT (()-[:MENTIONS]->(e))
            DETACH DELETE e
            """,
            kb_id=kb_id,
            document_id=document_id,
            content_version=content_version,
        )

    @staticmethod
    def _upsert_entity(
        tx,
        kb_id: str,
        document_id: str,
        file_name: str,
        content_version: int,
        operation_id: str,
        fencing_token: int,
        entity: GraphEntity,
    ) -> None:
        tx.run(
            """
            MERGE (e:KBEntity {kb_id: $kb_id, name: $name})
            SET e.entity_type = $entity_type
            MERGE (c:KBChunk {kb_id: $kb_id, document_id: $document_id, chunk_id: $chunk_id})
            SET c.file_name = $file_name,
                c.quote = $quote,
                c.page_no = $page_no,
                c.content_version = $content_version,
                c.operation_id = $operation_id,
                c.fencing_token = $fencing_token
            MERGE (c)-[:MENTIONS]->(e)
            """,
            kb_id=kb_id,
            document_id=document_id,
            file_name=file_name,
            chunk_id=entity.chunk_id,
            name=entity.name,
            entity_type=entity.entity_type,
            quote=entity.metadata.get("quote", ""),
            page_no=entity.metadata.get("page_no"),
            content_version=content_version,
            operation_id=operation_id,
            fencing_token=fencing_token,
        )

    @staticmethod
    def _upsert_relation(
        tx,
        kb_id: str,
        document_id: str,
        file_name: str,
        content_version: int,
        operation_id: str,
        fencing_token: int,
        relation: GraphRelation,
    ) -> None:
        tx.run(
            """
            MERGE (s:KBEntity {kb_id: $kb_id, name: $source})
            MERGE (t:KBEntity {kb_id: $kb_id, name: $target})
            MERGE (c:KBChunk {kb_id: $kb_id, document_id: $document_id, chunk_id: $chunk_id})
            SET c.file_name = $file_name,
                c.quote = $quote,
                c.page_no = $page_no,
                c.content_version = $content_version,
                c.operation_id = $operation_id,
                c.fencing_token = $fencing_token
            MERGE (c)-[:ASSERTS]->(r:KBRelation {
              kb_id: $kb_id,
              document_id: $document_id,
              chunk_id: $chunk_id,
              source: $source,
              target: $target,
              relation_type: $relation_type
            })
            MERGE (s)-[:RELATED {type: $relation_type}]->(t)
            """,
            kb_id=kb_id,
            document_id=document_id,
            file_name=file_name,
            chunk_id=relation.chunk_id,
            source=relation.source,
            target=relation.target,
            relation_type=relation.relation_type,
            quote=relation.metadata.get("quote", ""),
            page_no=relation.metadata.get("page_no"),
            content_version=content_version,
            operation_id=operation_id,
            fencing_token=fencing_token,
        )

    @staticmethod
    def _search(
        tx,
        kb_id: str,
        query: str,
        active_versions: dict[str, int],
        top_k: int,
    ) -> list[dict[str, Any]]:
        result = tx.run(
            """
            MATCH (s:KBEntity {kb_id: $kb_id})-[:RELATED]->(t:KBEntity {kb_id: $kb_id})
            WHERE toLower(s.name) CONTAINS toLower($query)
               OR toLower(t.name) CONTAINS toLower($query)
            MATCH (c:KBChunk {kb_id: $kb_id})-[:ASSERTS]->(r:KBRelation {
              source: s.name,
              target: t.name
            })
            WHERE $active_versions[c.document_id] = coalesce(c.content_version, 1)
            RETURN coalesce(c.document_id, '') AS document_id,
                   coalesce(c.file_name, '') AS file_name,
                   coalesce(c.chunk_id, '') AS chunk_id,
                   coalesce(c.quote, s.name + ' -> ' + t.name) AS content,
                   c.quote AS quote,
                   c.page_no AS page_no,
                   s.name AS entity,
                   t.name AS target,
                   coalesce(r.relation_type, 'related_to') AS relation_type,
                   0.75 AS score
            LIMIT $top_k
            """,
            kb_id=kb_id,
            query=query,
            active_versions=active_versions,
            top_k=top_k,
        )
        return [dict(record) for record in result]


def build_graph_store_from_settings(settings_obj) -> Neo4jGraphStore:
    """Create graph store from the global settings object."""
    return Neo4jGraphStore(
        GraphStoreConfig(
            enabled=bool(settings_obj.graph_store_enabled),
            uri=settings_obj.neo4j_uri,
            username=settings_obj.neo4j_username,
            password=settings_obj.neo4j_password,
            database=settings_obj.neo4j_database,
        )
    )
