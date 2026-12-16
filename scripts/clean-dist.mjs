import { rmSync } from "node:fs";

// 消したソースの出力が残ると、tarball に混ざる
rmSync("dist", { recursive: true, force: true });
