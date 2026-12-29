// On / off switch. checked: current state; label: accessible name and tooltip; onToggle(): called on click;
// disabled: cannot be switched.
export default function ToggleButton({ checked, label, onToggle, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      className="toggle-btn"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onToggle}
    >
      <span className="toggle-knob" />
    </button>
  );
}
