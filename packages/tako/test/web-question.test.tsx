// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PermissionRequest } from "../src/shared/rpc-contract.js";
import { sampleModels, sampleQuestion } from "../src/web/catalog/samples.js";
import { ModelSelect, ModelsContext } from "../src/web/ModelSelect.js";
import { PermissionPrompt } from "../src/web/PermissionPrompt.js";

afterEach(cleanup);

function prompt(request: PermissionRequest = sampleQuestion()) {
  const onAnswer = vi.fn();
  render(<PermissionPrompt request={request} onAnswer={onAnswer} />);
  return onAnswer;
}
const answerButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Answer" });

describe("Claude の質問", () => {
  it("1 つ選ぶ質問と複数選ぶ質問に答え、質問の文を鍵にして返す", () => {
    const request = sampleQuestion();
    const onAnswer = prompt(request);
    expect(answerButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /Temporal/ }));
    fireEvent.click(screen.getByRole("radio", { name: /date-fns/ }));
    expect(answerButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /RFC 2822/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /ISO 8601/ }));
    fireEvent.click(answerButton());
    expect(onAnswer).toHaveBeenCalledWith({
      behavior: "allow",
      updatedInput: {
        ...request.input,
        answers: {
          "Which date library should I use?": "date-fns",
          "Which formats should the parser accept?": "ISO 8601, RFC 2822",
        },
      },
    });
  });

  it("自分の言葉で答えられる。1 つ選ぶ質問では選択肢を外し、複数選ぶ質問では添える", () => {
    const onAnswer = prompt();
    fireEvent.click(screen.getByRole("radio", { name: /Temporal/ }));
    const [library, formats] = screen.getAllByLabelText("Your own answer");
    fireEvent.change(library as HTMLElement, { target: { value: " luxon " } });
    fireEvent.click(screen.getByRole("checkbox", { name: /ISO 8601/ }));
    fireEvent.change(formats as HTMLElement, { target: { value: "Unix" } });
    fireEvent.keyDown(formats as HTMLElement, { key: "Enter", metaKey: true });
    expect(onAnswer.mock.calls[0]?.[0].updatedInput.answers).toEqual({
      "Which date library should I use?": "luxon",
      "Which formats should the parser accept?": "ISO 8601, Unix",
    });
  });

  it("その他を選んで何も書いていない間は送れない", () => {
    prompt();
    fireEvent.click(screen.getByRole("radio", { name: /Temporal/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /ISO 8601/ }));
    expect(answerButton().disabled).toBe(false);
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    expect(answerButton().disabled).toBe(true);
  });

  it("選んだ選択肢の見本を出し、答えに添える", () => {
    const question = "Which layout?";
    const onAnswer = prompt(
      sampleQuestion({
        input: {
          questions: [
            {
              question,
              header: "Layout",
              multiSelect: false,
              options: [
                { label: "Wide", description: "", preview: "[ | ]" },
                { label: "Tall", description: "", preview: "[ - ]" },
              ],
            },
          ],
        },
      }),
    );
    expect(screen.queryByText("[ - ]")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Tall" }));
    expect(screen.getByText("[ - ]")).toBeDefined();
    expect(screen.queryByText("[ | ]")).toBeNull();
    fireEvent.click(answerButton());
    expect(onAnswer.mock.calls[0]?.[0].updatedInput).toMatchObject({
      answers: { [question]: "Tall" },
      annotations: { [question]: { preview: "[ - ]" } },
    });
  });

  it("答えずに断れる", () => {
    const onAnswer = prompt();
    fireEvent.click(screen.getByRole("button", { name: "Do not answer" }));
    expect(onAnswer).toHaveBeenCalledWith({
      behavior: "deny",
      message: "The user chose not to answer these questions.",
    });
  });

  it("tako の再起動で答えられなくなった質問には、答えるボタンを出さない", () => {
    prompt(sampleQuestion({ stale: true }));
    expect(screen.queryByRole("button", { name: "Answer" })).toBeNull();
    expect(screen.getByText(/tako stopped before/)).toBeDefined();
  });

  it.each([
    { questions: [] },
    { questions: [{ question: "No options?", options: [] }] },
    {
      questions: [1, 2].map(() => ({
        question: "Same?",
        options: [{ label: "Yes" }],
      })),
    },
  ])("形が読めない質問は、許可の確認の欄で出す %#", (input) => {
    prompt(sampleQuestion({ input }));
    expect(screen.getByRole("button", { name: "Allow" })).toBeDefined();
  });
});

describe("モデルの選択", () => {
  const select = (value: string | null) => {
    const onChange = vi.fn();
    render(
      <ModelsContext.Provider value={sampleModels()}>
        <ModelSelect value={value} onChange={onChange} />
      </ModelsContext.Provider>,
    );
    const element = screen.getByLabelText<HTMLSelectElement>("Model");
    return {
      onChange,
      element,
      labels: [...element.options].map((option) => option.textContent),
    };
  };

  it("claude が知らせたモデルを並べ、空の選択は設定に任せる", () => {
    const { onChange, element, labels } = select("small");
    expect(labels).toEqual(["Follow settings", "Large", "Small"]);
    expect(element.value).toBe("small");
    fireEvent.change(element, { target: { value: "large" } });
    fireEvent.change(element, { target: { value: "" } });
    expect(onChange.mock.calls).toEqual([["large"], [null]]);
  });

  it("一覧にないモデルを使っているときは、その名前も並べる", () => {
    const { element, labels } = select("retired-model");
    expect(element.value).toBe("retired-model");
    expect(labels).toEqual([
      "Follow settings",
      "retired-model",
      "Large",
      "Small",
    ]);
  });
});
