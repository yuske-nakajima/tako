# tako-plugin-kit

[日本語](./README.ja.md)

Types and theme tokens for building [tako](https://github.com/yuske-nakajima/tako) plugins.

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

## Theme

`themes`, `typography`, `space`, `radius`, and `motion` hold the values tako uses for its screens.
`themeCss()` turns them into CSS variables that start with `--tako-`.
The colors follow the light or dark setting of the OS. Set `data-tako-theme="light"` or `"dark"` on an element to fix them.
With the reduce motion setting, the duration variables become `0ms`.

```ts
import { themeCss } from "@yuske-nakajima/tako-plugin-kit";

const style = document.createElement("style");
style.textContent = themeCss();
document.head.append(style);
```

```css
.card {
  background: var(--tako-color-surface);
  border-radius: var(--tako-radius-md);
  transition: opacity var(--tako-duration-short) var(--tako-easing-standard);
}
```

tako-plugin-kit is not an official Anthropic product and is not affiliated with Anthropic.

## License

[MIT](./LICENSE)
