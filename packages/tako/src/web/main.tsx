import { themeCss } from "@yuske-nakajima/tako-plugin-kit";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import "./styles.css";
import { restoreTheme } from "./theme.js";

const theme = document.createElement("style");
theme.textContent = themeCss();
document.head.prepend(theme);
restoreTheme();

const root = document.getElementById("root");
if (!root) throw new Error("#root がありません");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
