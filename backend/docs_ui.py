"""Standard Swagger UI page for ``GET /api/docs``."""

from __future__ import annotations

SWAGGER_UI_HTML = """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>WattWatch API — Swagger UI</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css">
  <style>
    html { box-sizing: border-box; overflow-y: scroll; }
    *, *:before, *:after { box-sizing: inherit; }
    body { margin: 0; background: #fafafa; }
    #fallback {
      display: none;
      max-width: 720px;
      margin: 40px auto;
      padding: 20px 24px;
      border: 1px solid #fecaca;
      border-radius: 10px;
      background: #fef2f2;
      color: #991b1b;
      font: 14px/1.5 system-ui, sans-serif;
    }
    #fallback a { color: #1d4ed8; font-weight: 600; }
  </style>
</head>
<body>
  <div id="swagger-ui"></div>
  <div id="fallback">
    Swagger UI assets could not be loaded from the CDN. Check internet access or
    import the live <a href="/api/openapi.json">OpenAPI 3.0.3 JSON</a> into
    Postman, Insomnia, or a local Swagger Editor.
  </div>
  <noscript>
    <p style="padding:24px;font-family:system-ui,sans-serif">
      Enable JavaScript to use Swagger UI, or view <a href="/api/openapi.json">/api/openapi.json</a> directly.
    </p>
  </noscript>
  <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-standalone-preset.js"></script>
  <script>
    window.addEventListener("load", function () {
      if (typeof SwaggerUIBundle === "undefined") {
        document.getElementById("fallback").style.display = "block";
        return;
      }
      window.ui = SwaggerUIBundle({
        url: "/api/openapi.json",
        dom_id: "#swagger-ui",
        deepLinking: true,
        filter: true,
        displayRequestDuration: true,
        docExpansion: "list",
        tryItOutEnabled: true,
        presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
        plugins: [SwaggerUIBundle.plugins.DownloadUrl],
        layout: "StandaloneLayout"
      });
    });
  </script>
</body>
</html>
"""


def render_docs_html() -> str:
    return SWAGGER_UI_HTML
