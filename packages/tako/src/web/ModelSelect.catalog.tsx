import { defineCatalog } from "./catalog/defineCatalog.js";
import { sampleModels } from "./catalog/samples.js";
import { ModelSelect, ModelsContext } from "./ModelSelect.js";

export default defineCatalog<{ value: string | null; loaded: boolean }>({
  title: "Model selector",
  description:
    "Chooses the model for a session. The list comes from Claude Code, so tako does not name any model itself.",
  render: ({ value, loaded }) => (
    <ModelsContext.Provider value={loaded ? sampleModels() : []}>
      <ModelSelect value={value} onChange={() => {}} />
    </ModelsContext.Provider>
  ),
  stories: [
    { name: "Follow settings", args: { value: null, loaded: true } },
    { name: "Chosen", args: { value: "small", loaded: true } },
    {
      name: "Not in the list",
      note: "The session keeps a model that Claude Code no longer lists.",
      args: { value: "retired-model", loaded: true },
    },
    {
      name: "List not available",
      note: "Claude Code did not answer. Only the settings can be used.",
      args: { value: null, loaded: false },
    },
  ],
});
