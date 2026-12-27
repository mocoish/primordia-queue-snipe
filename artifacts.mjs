import fs from "node:fs";
function artifact(name, source = name) {
  return JSON.parse(
    fs.readFileSync(
      new URL("./out/" + source + ".sol/" + name + ".json", import.meta.url),
      "utf8",
    ),
  );
}
export const compact = artifact("QueueSnapshot").bytecode.object;
export const quote = artifact("Quote").bytecode.object;
export const selectedCode = {
  first: artifact("BuySelected", "SelectedWorld").bytecode.object,
  runtime: artifact("SelectedWorld").deployedBytecode.object,
};
