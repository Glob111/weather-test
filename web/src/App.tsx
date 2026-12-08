import { useState } from 'react';
import { request } from './api.ts';
import { usePoll } from './usePoll.ts';
import Hexagon from './Hexagon.tsx';
import UserPanel from './UserPanel.tsx';
import Chat from './Chat.tsx';
import type { LocationsResponse } from './types.ts';

export default function App() {
  const { data, error, retry } = usePoll<LocationsResponse>('/api/locations', 5000);
  const [userId, setUserId] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState<number[]>([]);
  const [pipeline, setPipeline] = useState({ busy: false, text: '', failed: false });

  const locations = data?.locations ?? [];
  const selected = locations.find((l) => l.user.id === userId);
  const nowHour = Number((data?.now ?? '12:00').split(':')[0]);

  async function runPipeline() {
    setPipeline({ busy: true, text: 'Запускаємо…', failed: false });
    try {
      await request('/api/dev/run-pipeline', { method: 'POST' });
      setPipeline({ busy: false, text: 'Конвеєр запущено. Дані оновляться за кілька секунд.', failed: false });
      retry();
    } catch (e) {
      setPipeline({ busy: false, text: `Не вдалося запустити: ${(e as Error).message}`, failed: true });
    }
  }

  return (
    <main>
      <header>
        <h1>Погодні поради</h1>
        <p>
          Система отримує прогноз погоди для чотирьох міст України (кожне місто — шестикутна комірка сітки H3),
          обробляє його через черги та події, готує поради й надсилає сповіщення користувачам. Термінові
          попередження, наприклад про град, надходять одразу. Оберіть місто, щоб побачити дані його користувача.
        </p>
        <div className="toolbar">
          {data && <span className="muted">Дата: {data.date} · зараз {data.now}</span>}
          <button type="button" onClick={runPipeline} disabled={pipeline.busy}>
            Перезапустити конвеєр
          </button>
          <span role="status" className={pipeline.failed ? 'error-text' : 'muted'}>{pipeline.text}</span>
        </div>
      </header>

      {error && (
        <div className="notice error" role="alert">
          <span>
            {data
              ? `Не вдалося оновити дані: ${error}. Показано останні отримані.`
              : `Сервер ще не готовий: ${error}. Повторюємо спробу автоматично…`}
          </span>
          <button type="button" onClick={retry}>Спробувати зараз</button>
        </div>
      )}
      {!data && !error && <p className="notice" role="status">Завантаження…</p>}
      {data && locations.length === 0 && <p className="notice">Міст ще немає: база даних готується…</p>}

      <section className="hexes" aria-label="Міста">
        {locations.map((l) => (
          <Hexagon
            key={l.user.id}
            location={l}
            nowHour={nowHour}
            selected={l.user.id === userId}
            onSelect={() => setUserId(l.user.id)}
          />
        ))}
      </section>

      {/* key resets chat and notifications on city change, so another user's answer is never shown */}
      {data && selected ? (
        <div key={selected.user.id}>
          <Chat userId={selected.user.id} city={selected.city} />
          <UserPanel location={selected} date={data.date} nowHour={nowHour}
            dismissed={dismissed}
            onDismiss={(ids) => setDismissed((prev) => [...prev, ...ids])}
          />
        </div>
      ) : (
        locations.length > 0 && <p className="notice">Оберіть місто, щоб поставити запитання та побачити прогноз.</p>
      )}
    </main>
  );
}
