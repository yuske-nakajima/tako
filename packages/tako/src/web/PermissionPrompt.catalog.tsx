import type { PermissionRequest } from "../shared/rpc-contract.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { samplePermission } from "./catalog/samples.js";
import { PermissionPrompt } from "./PermissionPrompt.js";

export default defineCatalog<{ request: PermissionRequest }>({
  title: "Permission prompt",
  description:
    "Allow, deny, or edit the input and allow. Bash, Write and Edit show their arguments as fields; other tools show JSON. Long values wrap and scroll.",
  render: ({ request }) => (
    <PermissionPrompt request={request} onAnswer={() => {}} />
  ),
  stories: [
    { name: "Waiting", args: { request: samplePermission() } },
    {
      name: "Write with a description",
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
      name: "Edit",
      args: {
        request: samplePermission({
          toolName: "Edit",
          input: {
            file_path: "src/cart.js",
            old_string: "sum + item.price",
            new_string: "sum + item.price * item.quantity",
          },
          title: null,
        }),
      },
    },
    {
      name: "Long command",
      note: "The value wraps and scrolls inside a fixed height.",
      args: {
        request: samplePermission({
          input: {
            command: Array.from(
              { length: 40 },
              (_, index) => `echo "line ${index + 1} of a long script"`,
            ).join(" && "),
            description: "Print many lines",
          },
        }),
      },
    },
    {
      name: "Other tool",
      args: {
        request: samplePermission({
          toolName: "WebFetch",
          input: { url: "https://example.com", prompt: "Summarize the page" },
          title: null,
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
