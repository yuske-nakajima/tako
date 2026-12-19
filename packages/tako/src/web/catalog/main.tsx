import { themeCss } from "@yuske-nakajima/tako-plugin-kit";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import "./catalog.css";
import { Shell } from "./Shell.js";

const style = document.createElement("style");
style.textContent = themeCss();
document.head.prepend(style);

const root = document.getElementById("root");
if (!root) throw new Error("#root がありません");
createRoot(root).render(
  <StrictMode>
    <Shell />
  </StrictMode>,
);
