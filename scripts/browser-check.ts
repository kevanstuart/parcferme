import { readFileSync } from "node:fs";
import { createServer } from "node:http";

/**
 * `pnpm browser-check`: serves browser-check.html on http://localhost:8000 (this machine only),
 * to check in a real browser that a web page can use the live feed directly. Stop it with
 * Ctrl+C.
 */

const PORT = 8000;
const page = readFileSync(new URL("./browser-check.html", import.meta.url));

createServer((_request, response) => {
	response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
	response.end(page);
}).listen(PORT, "127.0.0.1", () => {
	console.log(`Open http://localhost:${PORT} in a browser. Ctrl+C to stop.`);
});
