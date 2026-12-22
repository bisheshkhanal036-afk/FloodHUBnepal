export default function AttributionList({ items }) {
  return (
    <div className="attribution">
      <h5>Data attribution</h5>
      <ul>
        {items.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
    </div>
  )
}
