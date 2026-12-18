# tako-plugin-kit

[日本語](./README.ja.md)

Types for building [tako](https://github.com/yuske-nakajima/tako) plugins.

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

`PluginManifest` describes the contents of `.tako-plugin/plugin.json`.

## License

[MIT](./LICENSE)
