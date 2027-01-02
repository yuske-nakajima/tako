import {
  motion,
  radius,
  space,
  themes,
  typography,
} from "@yuske-nakajima/tako-plugin-kit";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { KNOWN_COLORS, OTHER_COLORS } from "./pluginColors.js";
import { useTheme } from "./theme.js";

function Swatch({ name, color }: { name: string; color: string }) {
  return (
    <li>
      <span className="catalog-swatch" style={{ background: color }} />
      <code>{name}</code>
      <code>{color}</code>
    </li>
  );
}

function Colors() {
  const { color } = themes[useTheme()];
  return (
    <ul className="catalog-tokens">
      {Object.entries(color).map(([name, value]) => (
        <Swatch key={name} name={name} color={value} />
      ))}
    </ul>
  );
}

function PluginColors() {
  const theme = useTheme();
  return (
    <ul className="catalog-tokens">
      {Object.entries(KNOWN_COLORS).map(([name, color]) => (
        <Swatch key={name} name={name} color={color[theme]} />
      ))}
      {OTHER_COLORS.map((color) => (
        <Swatch key={color.light} name="(other)" color={color[theme]} />
      ))}
    </ul>
  );
}

function TextSizes() {
  return (
    <ul className="catalog-tokens">
      {Object.entries(typography.size).map(([name, size]) => (
        <li key={name} style={{ fontSize: size }}>
          {name} {size}px — The quick brown fox / いろはにほへと
        </li>
      ))}
    </ul>
  );
}

function Sizes() {
  return (
    <ul className="catalog-tokens">
      {Object.entries(space).map(([name, size]) => (
        <li key={name}>
          <span className="catalog-bar" style={{ width: size }} />
          <code>
            space {name} {size}px
          </code>
        </li>
      ))}
      {Object.entries(radius).map(([name, size]) => (
        <li key={name}>
          <span className="catalog-swatch" style={{ borderRadius: size }} />
          <code>
            radius {name} {size}px
          </code>
        </li>
      ))}
    </ul>
  );
}

function Motion() {
  return (
    <ul className="catalog-tokens">
      {Object.keys(motion.easing).map((name) => (
        <li key={name} className="catalog-motion">
          <span
            style={{ animationTimingFunction: `var(--tako-easing-${name})` }}
          />
          <code>{name}</code>
        </li>
      ))}
    </ul>
  );
}

const GROUPS = {
  colors: Colors,
  plugins: PluginColors,
  text: TextSizes,
  sizes: Sizes,
  motion: Motion,
};
const KINDS = ["colors", "plugins", "text", "sizes", "motion"] as const;

export default defineCatalog<{ group: (typeof KINDS)[number] }>({
  title: "Colors, sizes, and motion",
  description:
    "The values every part is made of. Plugins receive the same ones as CSS variables.",
  render: ({ group }) => {
    const Group = GROUPS[group];
    return <Group />;
  },
  choices: { group: KINDS },
  stories: [
    { name: "Colors", args: { group: "colors" } },
    {
      name: "Plugin colors",
      note: "Text on these colors uses the background color of the theme.",
      args: { group: "plugins" },
    },
    { name: "Text sizes", args: { group: "text" } },
    { name: "Spacing and corners", args: { group: "sizes" } },
    { name: "Motion", args: { group: "motion" } },
  ],
});
