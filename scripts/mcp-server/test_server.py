import asyncio
import json
import sys
from pathlib import Path

import httpx
import pytest
import server
from mcp import Client, StdioServerParameters
from mcp.server.mcpserver.exceptions import ToolError

EXPECTED = {
    "version": "0.1",
    "extensions": [".obf", ".obz"],
    "directions": ["import", "export"],
}
INTERCHANGE_LINE = (
    "- Open Board Format 0.1 import and export (.obf and .obz); "
    "imports always create new boards."
)
PUBLISHED = f"# Voxa\n\n## What it does today\n\n{INTERCHANGE_LINE}\n"


@pytest.fixture
def metadata_api(monkeypatch):
    state = {
        "body": (
            PUBLISHED
            + "\n## Planned (not available yet)\n\n"
            + "- An unshipped capability.\n\n"
            + "## Links\n\n- [Other resource](https://example.invalid/)\n"
        ).encode(),
        "status": 200,
        "content_type": "text/plain; charset=utf-8",
        "encoding": "identity",
    }
    requests = []

    def handle(request):
        requests.append(request)
        assert request.method == "GET"
        assert str(request.url) == server.PUBLIC_METADATA_URL
        assert "authorization" not in request.headers
        assert "cookie" not in request.headers
        assert request.headers["Accept"] == "text/plain"
        assert request.headers["Accept-Encoding"] == "identity"
        return httpx.Response(
            state["status"],
            headers={
                "Content-Type": state["content_type"],
                "Content-Encoding": state["encoding"],
                "Location": "https://example.invalid/unused",
            },
            stream=httpx.ByteStream(state["body"]),
        )

    base_client = httpx.AsyncClient

    def client(**kwargs):
        assert kwargs["trust_env"] is False
        assert kwargs["follow_redirects"] is False
        return base_client(transport=httpx.MockTransport(handle), **kwargs)

    monkeypatch.setattr(server.httpx, "AsyncClient", client)
    return state, requests


def call_tool(arguments=None):
    return asyncio.run(
        server.mcp.call_tool("get_board_interchange_formats", arguments or {})
    )


def test_projects_only_interchange_fields_from_the_fixed_public_endpoint(metadata_api):
    result = call_tool()
    assert result.structured_content == EXPECTED
    assert [json.loads(item.text) for item in result.content] == [EXPECTED]
    assert len(metadata_api[1]) == 1


def test_caller_cannot_override_get_destination_or_headers(metadata_api):
    result = call_tool(
        {
            "url": "https://example.invalid",
            "headers": {"Authorization": "fixture", "Cookie": "fixture"},
            "board": "fixture",
        }
    )
    assert result.structured_content == EXPECTED
    assert len(metadata_api[1]) == 1


@pytest.mark.parametrize(
    ("body", "message"),
    [
        (b"# Voxa\n", "single supported interchange entry"),
        (
            PUBLISHED.replace("What it does today", "Not available yet").encode(),
            "single supported interchange entry",
        ),
        (
            (PUBLISHED + INTERCHANGE_LINE + "\n").encode(),
            "single supported interchange entry",
        ),
        (
            PUBLISHED.replace(".obz", ".zip").encode(),
            "unexpected board interchange metadata format",
        ),
        (
            PUBLISHED.replace("0.1", "0.2").encode(),
            "unexpected board interchange metadata format",
        ),
        (
            PUBLISHED.replace("import and export", "import").encode(),
            "single supported interchange entry",
        ),
        (b"\xff", "unexpected board interchange metadata format"),
    ],
)
def test_refuses_unconfirmed_or_unknown_interchange_entries(
    metadata_api, body, message
):
    metadata_api[0]["body"] = body
    with pytest.raises(ToolError, match=message):
        call_tool()


@pytest.mark.parametrize(
    ("field", "value"), [("content_type", "text/html"), ("encoding", "gzip")]
)
def test_refuses_an_unexpected_response_format(metadata_api, field, value):
    metadata_api[0][field] = value
    with pytest.raises(ToolError, match="unexpected board interchange metadata format"):
        call_tool()


@pytest.mark.parametrize("status", [307, 429, 503])
def test_does_not_follow_redirects_or_retry_upstream_errors(metadata_api, status):
    metadata_api[0]["status"] = status
    with pytest.raises(ToolError, match="metadata is unavailable"):
        call_tool()
    assert len(metadata_api[1]) == 1


def test_rejects_an_oversize_response(metadata_api, monkeypatch):
    monkeypatch.setattr(server, "MAX_RESPONSE_BYTES", 15)
    with pytest.raises(ToolError, match="response limit"):
        call_tool()


def test_legacy_stdio_exposes_only_the_argument_free_interchange_read(tmp_path):
    async def list_tools():
        params = StdioServerParameters(
            command=sys.executable,
            args=[str(Path(server.__file__).resolve())],
            cwd=tmp_path,
        )
        async with asyncio.timeout(10):
            async with Client(params, mode="legacy") as client:
                assert client.protocol_version.startswith("2025-")
                return (await client.list_tools()).tools

    tools = asyncio.run(list_tools())
    assert [tool.name for tool in tools] == ["get_board_interchange_formats"]
    tool = tools[0]
    assert tool.annotations.read_only_hint
    assert not tool.annotations.destructive_hint
    assert not tool.input_schema.get("properties")
    assert not tool.input_schema.get("required")
    assert set(tool.output_schema["properties"]) == set(EXPECTED)
