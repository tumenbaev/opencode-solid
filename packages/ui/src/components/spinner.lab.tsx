import { Spinner } from "./spinner"

const docs = `### Overview
Braille indicator for AI activity: a running session, turn, subagent or tool. Busy session tabs, \`ActivityRing\`
and the session progress indicator render it. Other loading states use \`Loader\`.

### Variants and states
- Classic six-dot Braille in the code font, sized to match the surrounding text.

### Behavior
- Ten frames at 200ms each. Visible spinners stay in phase and offscreen spinners pause.
- Keeps animating under reduced motion so active work never reads as stalled.

### Accessibility
- Use alongside text or aria-live regions to convey loading state.
`

type Args = { size: number }

export default {
  title: "UI/Spinner",
  id: "components-spinner",
  component: Spinner,
  tags: ["autodocs"],
  args: { size: 16 },
  argTypes: {
    size: { control: { type: "range", min: 12, max: 48, step: 1 } },
  },
  render: (args: Args) => (
    <span class="inline-flex items-center gap-2" style={{ "font-size": `${args.size}px` }}>
      <Spinner width={args.size} />
      Thinking…
    </span>
  ),
  parameters: {
    docs: {
      description: {
        component: docs,
      },
    },
  },
}

export const Braille = {}
