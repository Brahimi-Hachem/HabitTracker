// Placeholder for tabs that ship in a later update (Log, Notes).
export function ComingNextScreen({ title }: { title: string }) {
  return (
    <section class="screen" aria-labelledby="soon-title">
      <header class="page-head">
        <h1 id="soon-title">{title}</h1>
      </header>
      <div class="empty">
        <p>Coming next.</p>
      </div>
    </section>
  );
}
