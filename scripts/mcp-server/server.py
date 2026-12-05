"""Local stdio tool for Voxa's public board interchange formats."""

import asyncio
import re
from typing import Literal

import httpx
from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import BaseModel, ConfigDict, ValidationError

PUBLIC_METADATA_URL = "https://voxa.madfam.io/llms.txt"
MAX_RESPONSE_BYTES = 8 * 1024
INTERCHANGE_ENTRY = re.compile(
    r"^- Open Board Format (?P<version>[^\s]+) "
    r"(?P<directions>[a-z]+ and [a-z]+) "
    r"\((?P<extensions>\.[a-z]+ and \.[a-z]+)\)(?:;[^\n]*)?\.$",
    re.MULTILINE,
)


class BoardInterchangeFormats(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    version: Literal["0.1"]
    extensions: tuple[Literal[".obf"], Literal[".obz"]]
    directions: tuple[Literal["import"], Literal["export"]]


mcp = MCPServer(
    "Voxa Board Interchange",
    instructions="Read Voxa's published Open Board Format compatibility.",
)


@mcp.tool(
    annotations=ToolAnnotations(
        readOnlyHint=True,
        destructiveHint=False,
        idempotentHint=True,
        openWorldHint=True,
    )
)
async def get_board_interchange_formats() -> BoardInterchangeFormats:
    """Read the Open Board Format version, file extensions, and directions Voxa supports."""
    body = bytearray()
    try:
        async with asyncio.timeout(10.0):
            async with httpx.AsyncClient(
                timeout=8.0, follow_redirects=False, trust_env=False
            ) as client:
                async with client.stream(
                    "GET",
                    PUBLIC_METADATA_URL,
                    headers={
                        "Accept": "text/plain",
                        "Accept-Encoding": "identity",
                    },
                ) as response:
                    response.raise_for_status()
                    media_type = response.headers.get("content-type", "").partition(
                        ";"
                    )[0]
                    encoding = response.headers.get("content-encoding", "identity")
                    if (
                        media_type.strip().lower() != "text/plain"
                        or encoding.lower() != "identity"
                    ):
                        raise ToolError(
                            "Voxa returned an unexpected board interchange metadata format."
                        )
                    async for chunk in response.aiter_raw(chunk_size=4096):
                        if len(body) + len(chunk) > MAX_RESPONSE_BYTES:
                            raise ToolError(
                                "Voxa board interchange metadata exceeded its response limit."
                            )
                        body.extend(chunk)
        metadata = body.decode("utf-8").replace("\r\n", "\n")
        _, _, shipped = metadata.partition("\n## What it does today\n")
        live_features, _, _ = shipped.partition("\n## ")
        entries = list(INTERCHANGE_ENTRY.finditer(live_features))
        if len(entries) != 1:
            raise ToolError(
                "Voxa did not publish a single supported interchange entry."
            )
        entry = entries[0]
        return BoardInterchangeFormats.model_validate(
            {
                "version": entry.group("version"),
                "extensions": tuple(entry.group("extensions").split(" and ")),
                "directions": tuple(entry.group("directions").split(" and ")),
            }
        )
    except (httpx.HTTPError, TimeoutError):
        raise ToolError("Voxa board interchange metadata is unavailable.") from None
    except (UnicodeDecodeError, ValidationError):
        raise ToolError(
            "Voxa returned an unexpected board interchange metadata format."
        ) from None


if __name__ == "__main__":
    mcp.run(transport="stdio")
