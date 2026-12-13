"""Extract displayable text without serializing tool calls or reasoning blocks."""


def display_text(content: object) -> str:
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ""
    parts = []
    for block in content:
        if isinstance(block, str):
            parts.append(block)
        elif isinstance(block, dict) and block.get("type") in ("text", "output_text"):
            if isinstance(block.get("text"), str):
                parts.append(block["text"])
    return "".join(parts)
