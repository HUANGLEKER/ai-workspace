"""Public-only HTTP for user-defined tools; DNS is checked and pinned per connection."""
import asyncio
import ipaddress
import socket

import httpx


async def resolve_addresses(host: str, port: int) -> list[str]:
    entries = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return list(dict.fromkeys(entry[4][0] for entry in entries))


_TRANSLATION_NETWORKS = tuple(ipaddress.ip_network(cidr) for cidr in ('64:ff9b::/96', '64:ff9b:1::/48', '2002::/16'))


def public_address(value):
    address = ipaddress.ip_address(value)
    return address.is_global and not any(address in network for network in _TRANSLATION_NETWORKS)


class PublicTransport(httpx.AsyncBaseTransport):
    def __init__(self):
        self.inner = httpx.AsyncHTTPTransport(retries=0)

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        url = request.url
        if url.scheme not in {'http', 'https'} or not url.host or url.userinfo:
            raise ValueError('工具 URL 必须是无用户信息的 HTTP/HTTPS 公网地址')
        addresses = await resolve_addresses(url.host, url.port or (443 if url.scheme == 'https' else 80))
        if not addresses or any(not public_address(ip) for ip in addresses):
            raise ValueError('工具 URL 不允许访问本机、内网或保留地址')
        headers = httpx.Headers(request.headers)
        headers['host'] = url.netloc.decode('ascii')
        pinned = httpx.Request(request.method, url.copy_with(host=addresses[0]), headers=headers,
                               stream=request.stream,
                               extensions={**request.extensions, 'sni_hostname': url.host})
        return await self.inner.handle_async_request(pinned)

    async def aclose(self):
        await self.inner.aclose()


def public_client(headers=None, timeout=30.0, auth=None, **kwargs) -> httpx.AsyncClient:
    return httpx.AsyncClient(**{**kwargs, 'headers': headers, 'timeout': timeout, 'auth': auth,
                               'transport': PublicTransport(), 'trust_env': False, 'follow_redirects': False})
