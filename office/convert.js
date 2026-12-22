import { WorkerBrowserConverter, createWasmPaths } from "./browser.js";
let ready;
export async function convert(file) {
  if (!crossOriginIsolated)
    throw Error(
      "PowerPoint needs an isolated browser tab. Reload this site in a recent version of Chrome or Edge and enable site data.",
    );
  if (!ready) {
    const base = new URL("./", import.meta.url).href;
    const converter = new WorkerBrowserConverter({
      ...createWasmPaths(base),
      browserWorkerJs: base + "browser.worker.global.js",
      onProgress: (info) => {
        document.getElementById("task").textContent =
          "LibreOffice · " + info.message;
      },
    });
    ready = converter
      .initialize()
      .then(() => converter)
      .catch((e) => {
        ready = null;
        throw e;
      });
  }
  const output = await (
    await ready
  ).convert(
    new Uint8Array(await file.arrayBuffer()),
    { outputFormat: "pdf" },
    file.name,
  );
  return new Uint8Array(output.data);
}
