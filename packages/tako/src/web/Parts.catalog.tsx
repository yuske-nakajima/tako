import { useState } from "react";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { Switch } from "./Switch.js";

function Buttons({ disabled }: { disabled: boolean }) {
  return (
    <div className="actions">
      <button type="button" className="primary" disabled={disabled}>
        Save
      </button>
      <button type="button" disabled={disabled}>
        Cancel
      </button>
      <button type="button" className="small" disabled={disabled}>
        Run now
      </button>
    </div>
  );
}

function Fields({ disabled }: { disabled: boolean }) {
  return (
    <div className="catalog-stack">
      <label>
        Name
        <input defaultValue="Morning check" disabled={disabled} />
      </label>
      <label>
        Model
        <select disabled={disabled}>
          <option>Default</option>
          <option>Small</option>
        </select>
      </label>
      <label>
        Instructions
        <textarea rows={3} placeholder="What to do" disabled={disabled} />
      </label>
    </div>
  );
}

function Switches({ disabled }: { disabled: boolean }) {
  const [on, setOn] = useState(true);
  const [other, setOther] = useState(false);
  return (
    <div className="actions">
      <Switch checked={on} label="On" disabled={disabled} onChange={setOn} />
      <Switch
        checked={other}
        label="Off"
        disabled={disabled}
        onChange={setOther}
      />
    </div>
  );
}

const PARTS = { buttons: Buttons, fields: Fields, switches: Switches };
const KINDS = ["buttons", "fields", "switches"] as const;

export default defineCatalog<{
  part: (typeof KINDS)[number];
  disabled: boolean;
}>({
  title: "Buttons, fields, and switches",
  description: "Only buttons have rounded corners. Everything else is square.",
  render: ({ part, disabled }) => {
    const Part = PARTS[part];
    return <Part disabled={disabled} />;
  },
  choices: { part: KINDS },
  stories: [
    { name: "Buttons", args: { part: "buttons", disabled: false } },
    { name: "Disabled buttons", args: { part: "buttons", disabled: true } },
    { name: "Fields", args: { part: "fields", disabled: false } },
    { name: "Switches", args: { part: "switches", disabled: false } },
  ],
});
