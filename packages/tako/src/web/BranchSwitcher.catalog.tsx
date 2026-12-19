import { BranchSwitcher } from "./BranchSwitcher.js";
import { defineCatalog } from "./catalog/defineCatalog.js";

export default defineCatalog<{ sessionIds: string[]; current: string }>({
  title: "Branch switcher",
  description: "Switches between sessions that branched from the same reply.",
  render: (args) => <BranchSwitcher {...args} onSwitch={() => {}} />,
  stories: [
    {
      name: "First of two",
      args: { sessionIds: ["s1", "s2"], current: "s1" },
    },
    {
      name: "Middle of three",
      args: { sessionIds: ["s1", "s2", "s3"], current: "s2" },
    },
  ],
});
