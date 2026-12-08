import { usePoll } from './usePoll.ts';
import { condition, temp, hourLabel } from './weather.ts';
import type { AdviceLevel, Location, Notification, NotificationsResponse } from './types.ts';

interface UserPanelProps {
  location: Location;
  date: string;
  nowHour: number;
  dismissed: number[];
  onDismiss: (ids: number[]) => void;
}

const LEVELS: Record<AdviceLevel, string> = { info: 'Інформація', warning: 'Увага', urgent: 'Терміново' };
const STATUSES: Record<Notification['status'], string> = { queued: 'у черзі', sent: 'надіслано' };

export default function UserPanel({ location, date, nowHour, dismissed, onDismiss }: UserPanelProps) {
  const { user, city, forecast, advice } = location;
  const { data, error, retry } = usePoll<NotificationsResponse>(`/api/users/${user.id}/notifications`, 4000);
  const notifications = data?.notifications ?? [];
  const urgent = notifications.filter((n) => n.type === 'urgent');
  const toast = urgent.find((n) => !dismissed.includes(n.id));

  return (
    <>
      {toast && (
        <div className="toast" role="alert">
          <div>
            <strong>⚠ {toast.title}</strong>
            <p>{toast.body}</p>
          </div>
          <button type="button" onClick={() => onDismiss(urgent.map((n) => n.id))}>Закрити</button>
        </div>
      )}

      <h2>{city}: {user.name} <span className="muted">(ID користувача: {user.id})</span></h2>

      {urgent.length > 0 && (
        <div className="banner">
          <strong>⚠ {urgent[0].title}</strong>
          <p>{urgent[0].body}</p>
        </div>
      )}

      <section className="card">
        <h3>Прогноз на сьогодні, {date}</h3>
        {forecast ? (
          <>
            {forecast.alerts.map((a) => (
              <p className="alert-line" key={`${a.type}-${a.fromHour}`}>
                ⚠ {a.message} ({hourLabel(a.fromHour)}–{hourLabel(a.toHour)})
              </p>
            ))}
            <ol className="timeline" tabIndex={0} aria-label="Погодинний прогноз">
              {forecast.hourly.map((h) => (
                <li
                  key={h.hour}
                  className={`${h.condition} ${h.hour === nowHour ? 'now' : ''} ${h.hour < nowHour ? 'past' : ''}`}
                  ref={h.hour === nowHour ? scrollToNow : undefined}
                >
                  <span>{h.hour === nowHour ? 'Зараз' : hourLabel(h.hour)}</span>
                  <span className="icon" role="img" aria-label={condition(h.condition).label}>
                    {condition(h.condition).icon}
                  </span>
                  <strong>{temp(h.tempC)}</strong>
                  <small>{h.precipMm} мм</small>
                  <small>{h.windMs} м/с</small>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <p className="muted">Прогноз ще готується…</p>
        )}
      </section>

      <section className={`card advice ${advice?.level ?? ''}`}>
        <h3>Порада {advice && <span className="badge">{LEVELS[advice.level] ?? advice.level}</span>}</h3>
        {advice ? (
          <>
            <strong>{advice.title}</strong>
            <p>{advice.text}</p>
          </>
        ) : (
          <p className="muted">Порада ще готується…</p>
        )}
      </section>

      <section className="card">
        <h3>Сповіщення</h3>
        {error && (
          <p className="error-text" role="alert">
            Не вдалося отримати сповіщення: {error} <button type="button" onClick={retry}>Повторити</button>
          </p>
        )}
        {!data && !error && <p className="muted">Завантаження…</p>}
        {data && notifications.length === 0 && <p className="muted">Сьогодні сповіщень немає.</p>}
        <ul className="notifications">
          {notifications.map((n) => (
            <li key={n.id} className={n.type}>
              <strong>{n.title}</strong>
              <p>{n.body}</p>
              <small className="muted">
                {n.type === 'urgent' ? 'Термінове' : 'Щоденне'} · {STATUSES[n.status] ?? n.status}
              </small>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

// Scrolls only the timeline (not the page) so the current hour is visible.
// The function is stable, so it runs only when the element appears.
function scrollToNow(el: HTMLLIElement | null) {
  const list = el?.parentElement;
  if (el && list) list.scrollLeft = el.offsetLeft - list.offsetLeft - el.offsetWidth;
}
