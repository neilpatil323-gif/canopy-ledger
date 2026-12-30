import { Component, type ReactNode } from 'react'

/** If the 3D view cannot start (no WebGL, a graphics error), the rest of the app keeps working and `onFail` can switch to 2D. */
export default class Fallback3D extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onFail() }
  render() { return this.state.failed ? null : this.props.children }
}