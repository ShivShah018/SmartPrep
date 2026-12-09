import { useState, useEffect, type FormEvent } from 'react';
import {
  generateFlashcardsApi,
  fetchFlashcardsApi,
  reviewFlashcardApi,
  deleteFlashcardDeckApi,
} from '../api/client';
import type { FlashcardDeck } from '../types';

interface Props {
  initialTopic?: string;
  initialSubject?: string;
}

export default function FlashcardsView({ initialTopic = '', initialSubject = '' }: Props) {
  const [decks, setDecks] = useState<FlashcardDeck[]>([]);
  const [activeDeck, setActiveDeck] = useState<FlashcardDeck | null>(null);
  const [cardIdx, setCardIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [topic, setTopic] = useState(initialTopic);
  const [subject, setSubject] = useState(initialSubject);
  const [count, setCount] = useState(6);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchFlashcardsApi().then(setDecks).catch(() => {});
  }, []);

  useEffect(() => {
    if (initialTopic) setTopic(initialTopic);
    if (initialSubject) setSubject(initialSubject);
  }, [initialTopic, initialSubject]);

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const deck = await generateFlashcardsApi({ topic: topic.trim(), subject, count });
      setDecks((prev) => [deck, ...prev]);
      setActiveDeck(deck);
      setCardIdx(0);
      setFlipped(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate flashcards.');
    } finally {
      setBusy(false);
    }
  };

  const handleRate = async (rating: 'easy' | 'medium' | 'hard') => {
    if (!activeDeck) return;
    const card = activeDeck.cards[cardIdx];
    if (!card) return;
    const updated = await reviewFlashcardApi(activeDeck.id, card.id, rating);
    setActiveDeck(updated);
    setDecks((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    setFlipped(false);
    if (cardIdx + 1 < updated.cards.length) {
      setCardIdx(cardIdx + 1);
    }
  };

  const handleDelete = async (id: string) => {
    await deleteFlashcardDeckApi(id);
    setDecks((prev) => prev.filter((d) => d.id !== id));
    if (activeDeck?.id === id) setActiveDeck(null);
  };

  const currentCard = activeDeck?.cards[cardIdx] || null;
  const dueCount = (deck: FlashcardDeck) =>
    deck.cards.filter((c) => !c.nextReviewAt || new Date(c.nextReviewAt).getTime() <= Date.now()).length;

  return (
    <div className="documents-view">
      <div className="view-header">
        <h1>Flashcards &amp; Spaced Repetition</h1>
        <p>Active-recall cards with deterministic interval scheduling (Easy / Medium / Hard).</p>
      </div>

      <form className="card" onSubmit={handleGenerate} style={{ display: 'grid', gap: '12px', marginBottom: '20px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Topic *</span>
            <input type="text" required value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Deadlock Prevention" disabled={busy} />
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Subject</span>
            <input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Operating Systems" disabled={busy} />
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Cards</span>
            <input type="number" min={1} max={15} value={count} onChange={(e) => setCount(Number(e.target.value))} disabled={busy} />
          </label>
        </div>
        {error && <div className="error-banner" role="alert">{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="submit" className="btn btn-primary" disabled={busy || !topic.trim()}>
            {busy ? 'Building deck...' : 'Generate Flashcard Deck'}
          </button>
        </div>
      </form>

      {activeDeck && currentCard && (
        <section className="card" style={{ marginBottom: '20px', textAlign: 'center', padding: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '12px' }}>
            <span>{activeDeck.title}</span>
            <span>Card {cardIdx + 1} / {activeDeck.cards.length} · Interval: {currentCard.intervalDays}d</span>
          </div>

          <div
            onClick={() => setFlipped(!flipped)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && setFlipped(!flipped)}
            style={{
              cursor: 'pointer',
              padding: '28px 20px',
              borderRadius: '10px',
              border: '1px solid var(--border)',
              background: 'var(--bg)',
              minHeight: '140px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              gap: '8px',
            }}
          >
            <span className="paper-chip" style={{ alignSelf: 'center' }}>{flipped ? 'ANSWER' : currentCard.type.toUpperCase()}</span>
            <div style={{ fontSize: '16px', fontWeight: 600 }}>
              {flipped ? currentCard.back : currentCard.front}
            </div>
            {flipped && currentCard.formula && (
              <div style={{ fontFamily: 'monospace', fontSize: '13px', color: 'var(--primary)' }}>{currentCard.formula}</div>
            )}
            <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>Click card to flip</div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', marginTop: '16px', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-ghost" disabled={cardIdx === 0} onClick={() => { setCardIdx(cardIdx - 1); setFlipped(false); }}>
              ← Prev
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => handleRate('hard')}>Hard (1d)</button>
            <button type="button" className="btn btn-secondary" onClick={() => handleRate('medium')}>Medium</button>
            <button type="button" className="btn btn-primary" onClick={() => handleRate('easy')}>Easy</button>
            <button type="button" className="btn btn-ghost" disabled={cardIdx + 1 >= activeDeck.cards.length} onClick={() => { setCardIdx(cardIdx + 1); setFlipped(false); }}>
              Next →
            </button>
          </div>
        </section>
      )}

      {decks.length > 0 && (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Saved Decks ({decks.length})</h3>
          <div style={{ display: 'grid', gap: '8px' }}>
            {decks.map((d) => (
              <div key={d.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: '8px' }}>
                <div>
                  <strong>{d.title}</strong>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    {d.cards.length} cards · {dueCount(d)} due
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => { setActiveDeck(d); setCardIdx(0); setFlipped(false); }}>Study</button>
                  <button type="button" className="btn btn-ghost" onClick={() => handleDelete(d.id)}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
