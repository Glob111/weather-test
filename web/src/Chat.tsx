import { useEffect, useRef, useState, type FormEvent } from 'react';
import { request } from './api.ts';
import type { ChatRequest, ChatResponse } from './types.ts';

interface ChatProps {
  userId: number;
  city: string;
}

interface ChatState {
  busy: boolean;
  reply: (ChatResponse & { question: string }) | null;
  error: string | null;
}

export default function Chat({ userId, city }: ChatProps) {
  const [message, setMessage] = useState('');
  const [state, setState] = useState<ChatState>({ busy: false, reply: null, error: null });
  const controller = useRef<AbortController>(null);

  // Abort the request if the user was switched
  useEffect(() => () => controller.current?.abort(), []);

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = message.trim();
    if (!text || state.busy) return;
    controller.current = new AbortController();
    const { signal } = controller.current;
    setState({ busy: true, reply: null, error: null });
    try {
      const reply = await request<ChatResponse>('/api/chat', {
        method: 'POST',
        body: { userId, message: text } satisfies ChatRequest,
        signal,
        timeout: 60000,
      });
      if (!signal.aborted) setState({ busy: false, reply: { ...reply, question: text }, error: null });
    } catch (err) {
      if (!signal.aborted) setState({ busy: false, reply: null, error: (err as Error).message });
    }
  }

  const { busy, reply, error } = state;
  return (
    <section className="card">
      <form onSubmit={send}>
        <label htmlFor="question">Запитання про погоду — {city}</label>
        <textarea
          id="question"
          rows={3}
          maxLength={1000}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Чи брати сьогодні парасольку?"
        />
        <button type="submit" disabled={busy || !message.trim()}>{busy ? 'Чекаємо відповідь…' : 'Надіслати'}</button>
      </form>
      {error && <p className="error-text" role="alert">{error}</p>}
      {reply && (
        <div className="answer" aria-live="polite">
          <p className="muted">Ви запитали: {reply.question}</p>
          <p>{reply.answer}</p>
          <span className="badge">
            {reply.source === 'claude' ? 'Відповідь від Claude' : 'Тестова відповідь (мок)'}
          </span>
        </div>
      )}
    </section>
  );
}
