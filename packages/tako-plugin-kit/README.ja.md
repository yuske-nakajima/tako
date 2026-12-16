# tako-plugin-kit

[English](./README.md)

[tako](https://github.com/yuske-nakajima/tako) のプラグインを作るための型です。

```bash
npm install @yuske-nakajima/tako-plugin-kit
```

```ts
import {
  PLUGIN_CONTRACT_VERSION,
  type PluginManifest,
} from "@yuske-nakajima/tako-plugin-kit";

const manifest: PluginManifest = {
  contract: PLUGIN_CONTRACT_VERSION,
  access: "read",
  views: [{ path: "/", title: "Sample" }],
};
```

`PluginManifest` は、`.tako-plugin/plugin.json` の内容を表します。

## ライセンス

[MIT](./LICENSE)
