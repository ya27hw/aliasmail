import { fireEvent, screen } from '@testing-library/react';
import { it, expect } from 'vitest';
import { renderWithProviders } from '../test/helpers';
import { ComposeProvider, useCompose } from './compose';
function Controls() {
  const { compose, openCompose, closeCompose } = useCompose();
  return <><p>{compose?.subject ?? 'closed'}</p><button onClick={() => openCompose({subject:'First'})}>First</button><button onClick={() => openCompose({subject:'Second'})}>Second</button><button onClick={closeCompose}>Close</button></>;
}
it('preserves the current composition and opens the next after it closes', () => {
  renderWithProviders(<ComposeProvider><Controls /></ComposeProvider>);
  fireEvent.click(screen.getByText('First', {selector:'button'}));
  fireEvent.click(screen.getByText('Second', {selector:'button'}));
  expect(screen.getByText('First', {selector:'p'})).toBeInTheDocument();
  fireEvent.click(screen.getByText('Close'));
  expect(screen.getByText('Second', {selector:'p'})).toBeInTheDocument();
});

function DraftControls() {
  const { compose, openCompose, closeCompose, setActiveDraftId, isDraftOpen } = useCompose();
  return <>
    <p>{compose?.subject ?? 'closed'}</p>
    <p>{isDraftOpen(42) ? 'draft open' : 'draft closed'}</p>
    <button onClick={() => openCompose({subject: 'First'})}>Open first</button>
    <button onClick={() => setActiveDraftId(42)}>Saved</button>
    <button onClick={() => openCompose({draftId: 42, subject: 'Duplicate'})}>Open duplicate</button>
    <button onClick={closeCompose}>Close first</button>
  </>;
}

it('tracks a newly saved draft and refuses to open a second copy', () => {
  renderWithProviders(<ComposeProvider><DraftControls /></ComposeProvider>);
  fireEvent.click(screen.getByText('Open first'));
  fireEvent.click(screen.getByText('Saved'));
  expect(screen.getByText('draft open')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Open duplicate'));
  fireEvent.click(screen.getByText('Close first'));
  expect(screen.getByText('closed')).toBeInTheDocument();
  expect(screen.getByText('draft closed')).toBeInTheDocument();
});
