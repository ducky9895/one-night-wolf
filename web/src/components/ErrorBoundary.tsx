import type { ReactNode } from 'react'
import { Component } from 'react'

type Props = { children: ReactNode }
type State = { error: Error | null }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error) {
    // Keep minimal; console helps debugging "black screen" issues.
    console.error('Render error:', error)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="page">
          <div className="card">
            <h2>页面出错</h2>
            <p className="error">{this.state.error.message || 'Unknown error'}</p>
            <button type="button" className="secondary" onClick={() => window.location.reload()}>
              刷新页面
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

