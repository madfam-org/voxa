# Voxa board interchange MCP

`get_board_interchange_formats` takes no arguments. It returns the published Open Board Format `version`, file `extensions`, and supported `directions`. The local stdio server makes one bounded, anonymous HTTPS GET to [Voxa's public capability reference](https://voxa.madfam.io/llms.txt).

See the [Voxa migration guide](../../docs/launch/MIGRATION.md) for file compatibility details.

Use Python 3.11 or later and [uv](https://docs.astral.sh/uv/). Run from the repository root.

```bash
uv run --locked --project scripts/mcp-server python scripts/mcp-server/server.py
```

Use absolute paths when configuring an MCP client that starts processes from another directory.

```json
{
  "mcpServers": {
    "voxa-board-interchange": {
      "command": "uv",
      "args": [
        "run",
        "--locked",
        "--project",
        "/path/to/voxa/scripts/mcp-server",
        "python",
        "/path/to/voxa/scripts/mcp-server/server.py"
      ]
    }
  }
}
```

Run the offline contract and stdio tests from the repository root.

```bash
uv run --locked --project scripts/mcp-server python -m pytest -q scripts/mcp-server
```
