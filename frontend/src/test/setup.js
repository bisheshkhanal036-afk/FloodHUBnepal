// Runs once before every test file (vite.config.js's test.setupFiles).
// Registers jest-dom's matchers (toBeInTheDocument, toHaveTextContent,
// etc.) against vitest's own `expect`, per @testing-library/jest-dom's
// vitest-specific entry point.
import '@testing-library/jest-dom/vitest'

// React 18 checks this global to decide whether it's safe to batch/flush
// state updates synchronously inside act(...) -- without it, every
// dispatch() in a renderHook-based test (state/__tests__/AppStateContext
// in particular) logs a spurious "not configured to support act" warning
// even though the test itself is correct.
globalThis.IS_REACT_ACT_ENVIRONMENT = true
