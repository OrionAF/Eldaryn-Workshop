<script>
  /**
   * WelcomeScreen.svelte - G0, the first-run page (ia.md §3.1): shown whenever the roster has no
   * character (first visit, after Reset all data, or a backup with none). "Start manually" (name and
   * class required, level optional) is here; restoring a backup (and, while it is switched on, game-data
   * import) is a link to Settings (`#/settings` works with an empty roster). Stat Priorities and Professions
   * need no character, so they open from here too.
   */
  import Panel from './ui/Panel.svelte';
  import NumberField from './ui/NumberField.svelte';
  import Button from './ui/Button.svelte';
  import Lantern from './shell/Lantern.svelte';
  import ClassCrest from './shell/ClassCrest.svelte';
  import DropZone from './ui/DropZone.svelte';
  import { rosterStore } from '../lib/rosterStore.svelte.js';
  import { CLASSES, classLabel, MAX_PLAYER_LEVEL } from '../lib/game/classes.js';
  import { requestImportFocus, importFlow, loadImportFile } from '../lib/importFlow.svelte.js';
  import { prefs } from '../lib/prefs.svelte.js';
  import { go } from '../lib/router.svelte.js';

  let name = $state('');
  let selectedClass = $state('');
  let level = $state(null);

  const missing = $derived([name.trim() ? null : 'a name', selectedClass ? null : 'a class'].filter(Boolean));
  const need = $derived(`Add ${missing.join(' and ')}`);
  const canCreate = $derived(missing.length === 0);

  function createCharacter() {
    if (!canCreate) return;
    rosterStore.addCharacter(name.trim(), selectedClass);
    if (level != null) rosterStore.setCharacterLevel(level);
  }

  function onSubmit(e) {
    e.preventDefault();
    createCharacter();
  }
</script>

<main id="main" class="welcome-shell" tabindex="-1">
  <div class="welcome-card">
    <header class="hero">
      <Lantern size={72} />
      <h1>Eldaryn Workshop</h1>
      <p class="subtitle">{prefs.showImport ? 'Bring in your character, or start from scratch.' : 'Create your character to get started.'} Everything stays on this device.</p>
      {#if prefs.showImport}
        <p class="subtitle" data-testid="welcome-import-link">
          Have a game profile? <a href="#/settings" onclick={requestImportFocus}>Import it in Settings → Advanced</a>.
        </p>
      {/if}
    </header>

    <div class="cols">
      <Panel title="New character" level="primary">
        <form class="manual" onsubmit={onSubmit} aria-label="New character">
          <fieldset>
            <legend>Class</legend>
            <div class="classes">
              {#each CLASSES as c (c)}
                <label class="class">
                  <input type="radio" name="class" value={c} bind:group={selectedClass} />
                  <ClassCrest cls={c} size={44} />
                  <span>{classLabel(c)}</span>
                </label>
              {/each}
            </div>
          </fieldset>
          <div class="fields">
            <label class="field">
              <span>Character name</span>
              <input type="text" placeholder="Character name" bind:value={name} />
            </label>
            <NumberField label="Level (optional)" bind:value={level} nullable min={1} max={MAX_PLAYER_LEVEL} />
          </div>
          <Button variant="primary" type="submit" disabled={!canCreate} reason={canCreate ? '' : need}>
            {canCreate ? 'Get started' : need}
          </Button>
        </form>
      </Panel>

      <div class="aside">
        <Panel title="Restore a backup">
          <div data-testid="welcome-restore">
            <DropZone
              onfile={(f) => loadImportFile(f, 'restore')}
              label="Choose a backup file, or drop it here"
              hint="A file saved with Export"
              error={importFlow.from === 'restore' ? importFlow.error : ''}
            />
          </div>
        </Panel>
        <Panel title="No character needed">
          <div class="browse">
            <p>What leaderboard players keep on their gear, for every class, spec and level.</p>
            <Button variant="secondary" onclick={() => go('tools/stat-priorities')}>View stat priority list</Button>
          </div>
          <div class="browse">
            <p>A levelling guide for every profession and specialization, and a crafting calculator.</p>
            <Button variant="secondary" onclick={() => go('tools/professions')}>Open profession guides</Button>
          </div>
        </Panel>
      </div>
    </div>

    <p class="privacy-note">
      100% local: everything runs in your browser and saves to this device only. No data or telemetry is ever sent to a server.
    </p>
  </div>
</main>

<style>
  /* The lamp stands in the dark and lights the page from above; everything else sits in its light. */
  .welcome-shell {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: var(--sp-10) var(--sp-6);
    background: radial-gradient(900px 560px at 50% 40px, var(--glow-page), transparent) no-repeat, var(--surface-1);
  }
  .welcome-card { width: 100%; max-width: 60rem; display: grid; gap: var(--sp-6); }
  .hero { display: grid; justify-items: center; gap: var(--sp-2); text-align: center; }
  h1 { margin: var(--sp-2) 0 0; font-family: var(--font-display); font-size: 44px; line-height: 1; }
  .subtitle { margin: 0; color: var(--text-soft); }
  .cols { display: grid; grid-template-columns: minmax(0, 6fr) minmax(0, 5fr); gap: var(--gutter); align-items: start; }
  .aside { display: grid; gap: var(--gutter); }

  .manual { display: grid; gap: var(--sp-5); }
  fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
  legend, .field { font-size: var(--fs-12); font-weight: var(--fw-medium); color: var(--text-muted); }
  legend { padding: 0; margin-bottom: var(--field-gap); }
  .classes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-2); }
  .class {
    position: relative;
    display: grid;
    justify-items: center;
    gap: var(--sp-2);
    padding: var(--sp-3) var(--sp-1);
    border: 1px solid transparent;
    border-radius: var(--r-2);
    background: var(--surface-3);
    color: var(--text-soft);
    font-size: var(--fs-13);
    font-weight: var(--fw-medium);
    cursor: pointer;
    transition: background-color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out);
  }
  /* the radio covers its card, so the whole card is the target; the ring is drawn on the card */
  .class input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
  .class:hover { background: var(--surface-4); }
  .class:has(input:checked) { border-color: var(--accent-500); box-shadow: 0 0 0 1px var(--accent-500); background: var(--surface-4); color: var(--text-ink); }
  .class:has(input:focus-visible) { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .fields { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: var(--sp-3); align-items: end; }
  .field { display: grid; gap: var(--field-gap); line-height: var(--field-label-h); }
  .field input { min-height: var(--control-h); }

  .browse { display: grid; gap: var(--sp-2); justify-items: start; }
  .browse p { margin: 0; font-size: var(--fs-13); color: var(--text-soft); }
  .privacy-note { margin: 0; font-size: var(--fs-12); color: var(--text-muted); text-align: center; }

  @media (max-width: 860px) {
    .welcome-shell { padding: var(--sp-6) var(--page-pad-phone); }
    .cols { grid-template-columns: minmax(0, 1fr); }
    h1 { font-size: var(--fs-34); }
  }
  @media (max-width: 420px) { .classes { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
