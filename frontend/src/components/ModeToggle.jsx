/** A row of buttons of which one is active. `options` is [[value, label], ...]. */
export default function ModeToggle({ className, options, value, onChange }) {
  return (
    <div className={`mode-toggle ${className}`}>
      {options.map(([option, label]) => (
        <button
          key={option}
          type="button"
          className={`mode-toggle__button ${value === option ? 'mode-toggle__button--active' : ''}`}
          onClick={() => value !== option && onChange(option)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
