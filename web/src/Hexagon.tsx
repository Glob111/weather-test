import { condition, temp } from './weather.ts';
import type { Location } from './types.ts';

interface HexagonProps {
  location: Location;
  nowHour: number;
  selected: boolean;
  onSelect: () => void;
}

export default function Hexagon({ location, nowHour, selected, onSelect }: HexagonProps) {
  const current = location.forecast?.hourly.find((h) => h.hour === nowHour);
  const weather = current && condition(current.condition);
  const level = location.advice?.level;

  return (
    <button
      type="button"
      className={`hex ${current?.condition ?? 'unknown'} ${selected ? 'selected' : ''}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <svg viewBox="0 0 200 230" aria-hidden="true">
        <polygon points="100,4 196,59 196,171 100,226 4,171 4,59" />
        <text x="100" y="58" className="hex-city">{location.city}</text>
        <text x="100" y="105" className="hex-icon">{weather?.icon ?? '⏳'}</text>
        <text x="100" y="150" className="hex-temp">{current ? temp(current.tempC) : '—'}</text>
        <text x="100" y="177" className="hex-label">{weather?.label ?? 'Очікуємо дані'}</text>
        {level === 'urgent' && <text x="100" y="202" className="hex-urgent">⚠ Терміново</text>}
      </svg>
      <span className="sr-only">
        {location.city}: {current && weather ? `${weather.label}, ${temp(current.tempC)}` : 'очікуємо дані'}
        {level === 'urgent' ? ', термінове попередження' : ''}
      </span>
    </button>
  );
}
