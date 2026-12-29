import { fireEvent, screen } from '@testing-library/react-native'

// Native layout is not delivered by the React test renderer.
export async function layoutMap() {
  await fireEvent(await screen.findByLabelText('Local trip map'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 460 } },
  })
}

// Exercise the same activation and review path available to switch users.
export async function button(label: string) {
  await fireEvent.press(await screen.findByLabelText(label))
}
export async function advance(label: string) {
  await button(label)
  await fireEvent.press(await screen.findByText('Confirm ' + label.toLowerCase()))
}
export async function back() {
  const stack = await screen.findAllByLabelText('Back')
  await fireEvent.press(stack[stack.length - 1])
}
