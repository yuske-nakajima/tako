import type { PermissionRequest } from "../shared/rpc-contract.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { samplePermission } from "./catalog/samples.js";
import { PermissionPrompt } from "./PermissionPrompt.js";

export default defineCatalog<{ request: PermissionRequest }>({
  title: "Permission prompt",
  description: "Allow, deny, or edit the input and allow.",
  render: ({ request }) => (
    <PermissionPrompt request={request} onAnswer={() => {}} />
  ),
  stories: [
    { name: "Waiting", args: { request: samplePermission() } },
    {
      name: "With a description",
      args: {
        request: samplePermission({
          toolName: "Write",
          input: { file_path: "src/date.ts", content: "export {};" },
          title: null,
          description: "Claude will overwrite this file.",
        }),
      },
    },
    {
      name: "tako restarted",
      note: "The request can no longer be answered. Resuming lets Claude ask again.",
      args: { request: samplePermission({ stale: true }) },
    },
  ],
});
