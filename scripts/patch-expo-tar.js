// Expo CLI 54 expects tar 7's writable extractor. Keep the patched tar 8
// dependency and supply the archive as an async iterable, preserving Expo's
// checksum, file selection, path rewriting and extraction options.
const fs = require("node:fs");
const path = require("node:path");

function patchExpoTar() {
  let cli;
  try {
    cli = require.resolve("@expo/cli/package.json", {
      paths: [path.resolve(__dirname, "../mobile")],
    });
  } catch (error) {
    if (error.code === "MODULE_NOT_FOUND") return; // server-only installation
    throw error;
  }
  if (!require(cli).version.startsWith("54.")) return;
  const file = path.join(path.dirname(cli), "build/src/utils/npm.js");
  const source = fs.readFileSync(file, "utf8");
  if (source.includes("input: hashedArchive()")) return;
  const before = `    const transformStream = new (_stream()).PassThrough();
    transformStream.on('data', (chunk)=>{
        hash.update(chunk);
    });
    await pipeline(stream, transformStream, (0, _tar().extract)({`;
  const after = `    async function* hashedArchive() {
        for await (const chunk of stream) {
            hash.update(chunk);
            yield chunk;
        }
    }
    await (0, _tar().extract)({
        input: hashedArchive(),`;
  if (!source.includes(before) || !source.includes("}, fileList));")) {
    throw new Error(
      "Expo template extraction changed. Review the tar 8 postinstall patch.",
    );
  }
  fs.writeFileSync(
    file,
    source.replace(before, after).replace("}, fileList));", "}, fileList);"),
  );
}

patchExpoTar();
