import { Button } from "@opencode/ui/button"
import { DockPrompt } from "./dock-prompt"

export default {
  title: "OpenCode/Requests/Prompt frame",
  id: "components-dock-prompt",
  component: DockPrompt,
  parameters: {
    docs: {
      description: {
        component:
          "The shared frame for questions, MCP forms and permission requests. See Session/Question dock for interactive questions and Session/Complete workspace for full examples.",
      },
    },
  },
}

export const Question = {
  args: { prompt: "Which Session layout should I implement?" },
  render: (args: { prompt: string }) => (
    <DockPrompt
      kind="question"
      header={
        <>
          <div data-slot="question-header-top">
            <div data-slot="question-header-title">Question</div>
          </div>
          <div data-slot="question-details">
            <div data-slot="question-text">{args.prompt}</div>
          </div>
        </>
      }
      footer={
        <>
          <Button size="large" variant="ghost">
            Dismiss
          </Button>
          <Button size="large" variant="submit">
            Submit
          </Button>
        </>
      }
    >
      <div data-slot="question-options" />
    </DockPrompt>
  ),
}

export const Permission = {
  args: { command: "npm publish --tag canary" },
  render: (args: { command: string }) => (
    <DockPrompt
      kind="permission"
      header={<div class="text-13-medium text-text-strong">Permission required</div>}
      footer={
        <>
          <Button size="normal" variant="ghost">
            Deny
          </Button>
          <Button size="normal" variant="contrast">
            Allow once
          </Button>
        </>
      }
    >
      <code class="text-12-regular text-text-base">{args.command}</code>
    </DockPrompt>
  ),
}
