<script>
  /**
   * Rail.svelte - the one navigation tree (ia.md §2, design-system §4.1/§4.27).
   *
   * `<nav aria-label="Main">` lists the 19 pages in three groups. CSS lays it out as the full rail
   * (>= 1280), the 64px icon rail (labels hidden, `data-tip` flyout) and, on a phone, as the area
   * strip under the top bar (only the current area's group, scrolling sideways). `<nav
   * aria-label="Areas">` is the phone bottom tab bar (Character / Builds / Tools); CSS shows
   * one or the other. There is no JS breakpoint switch.
   *
   * Items are plain anchors, so Back/Forward, deep links and open-in-new-tab work without handlers.
   */
  import { AREAS } from '../../lib/routes.js';
  import { navGroups } from '../navVisibility.js';
  import { areaHash } from '../../lib/router.svelte.js';
  import NavIcon from './NavIcon.svelte';
  import { glide } from '../../lib/motion.js';

  let { route, character } = $props();

  const groups = $derived(navGroups(character));
  const currentArea = $derived(route.kind === 'page' ? route.area : null);

  // Re-read when the route changes: the router has just stored the page as that area's last-used.
  const areaLinks = $derived.by(() => {
    void route;
    return Object.fromEntries(AREAS.map((a) => [a.id, areaHash(a.id)]));
  });

  const idFor = (areaId) => `rail-head-${areaId}`;
  /** Phone strip labels that would not fit; the full label stays on the rail and is the link's name. */
  const SHORT_LABEL = { 'tools/oblivion': 'Oblivion' };

  // Keep the current page's link on screen: the phone strip scrolls sideways and the rail scrolls
  // down on a short window. Only the nav's own scroll moves, never the page.
  let rail = $state(null);
  $effect(() => {
    void route;
    const link = rail?.querySelector('[aria-current="page"]');
    if (!link) return;
    const box = rail.getBoundingClientRect();
    const at = link.getBoundingClientRect();
    if (at.left < box.left || at.right > box.right) rail.scrollLeft += at.left - box.left - (box.width - at.width) / 2;
    if (at.top < box.top || at.bottom > box.bottom) rail.scrollTop += at.top - box.top - (box.height - at.height) / 2;
  });
</script>

<nav class="rail" aria-label="Main" bind:this={rail} use:glide={{ on: route, selector: '.item[aria-current="page"]', pseudo: '::before' }}>
  {#each groups as { area, items } (area.id)}
    <section class="group" class:current={currentArea === area.id} aria-labelledby={idFor(area.id)}>
      <h2 class="group-head micro-label" id={idFor(area.id)}>{area.label}</h2>
      <ul>
        {#each items as { page, locked, needsClass } (page.id)}
          <li>
            <a
              class="item"
              href={`#/${page.id}`}
              data-tip={page.label}
              data-page={page.id}
              aria-label={SHORT_LABEL[page.id] ? page.label : undefined}
              aria-current={route.kind === 'page' && route.id === page.id ? 'page' : undefined}
            >
              <span class="glyph"><NavIcon name={page.id} /></span>
              {#if SHORT_LABEL[page.id]}
                <span class="label label-full">{page.label}</span>
                <span class="label label-short" aria-hidden="true">{SHORT_LABEL[page.id]}</span>
              {:else}
                <span class="label">{page.label}</span>
              {/if}
              {#if locked}
                <span class="tag lock"><NavIcon name="lock" size={14} /><span class="visually-hidden">locked</span></span>
              {:else if needsClass}
                <span class="tag">needs class</span>
              {/if}
            </a>
          </li>
        {/each}
      </ul>
    </section>
  {/each}
  <div class="foot">
    <a class="item" href="#/settings" data-tip="Data & Settings" aria-current={route.kind === 'settings' ? 'page' : undefined}>
      <span class="glyph"><NavIcon name="settings" /></span>
      <span class="label">Data & Settings</span>
    </a>
    <p class="privacy">Everything stays on this device.</p>
  </div>
</nav>

<nav class="areas" aria-label="Areas">
  {#each AREAS as area (area.id)}
    <a class="tab" href={areaLinks[area.id]} aria-current={currentArea === area.id ? 'page' : undefined}>
      <span class="glyph"><NavIcon name={area.id} size={20} /></span>
      <span class="micro-label">{area.label}</span>
    </a>
  {/each}
</nav>

<style>
  .rail {
    position: sticky;
    top: var(--topbar-h);
    align-self: start;
    height: calc(100vh - var(--topbar-h) - var(--strip-h, 0px)); /* its foot is on screen before any scroll */
    overflow-y: auto;
    width: var(--rail-w);
    padding: 0 var(--sp-3) var(--sp-3);
    display: flex;
    flex-direction: column;
    background: var(--surface-1);
    z-index: var(--z-rail);
  }
  .group + .group { margin-top: var(--sp-3); }
  .group-head {
    margin: 0;
    padding: var(--sp-1) var(--sp-3);
    color: var(--text-muted);
  }
  ul { list-style: none; margin: 0; padding: 0; }
  .item {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    min-height: var(--rail-item-h);
    padding: 0 var(--sp-3);
    border-radius: var(--r-1);
    color: var(--text-soft);
    text-decoration: none;
    white-space: nowrap;
    font-size: var(--fs-14);
    isolation: isolate;
    transition: color var(--dur-1) var(--ease-out), background-color var(--dur-1) var(--ease-out);
  }
  .item:hover { background: var(--surface-2); color: var(--text-ink); }
  .item[aria-current='page'] { color: var(--accent-200); font-weight: var(--fw-medium); background: none; }
  /* The current page is the lit one. The pill is a pseudo-element so it can glide from the page before
     (lib/motion.js). */
  .item[aria-current='page']::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: var(--r-1);
    background: var(--accent-tint);
  }
  .glyph { display: inline-flex; justify-content: center; width: 18px; color: var(--text-muted); transition: color var(--dur-1) var(--ease-out); }
  .item:hover .glyph { color: var(--text-soft); }
  .item[aria-current='page'] .glyph { color: var(--accent-400); }
  .label-short { display: none; }
  .lock { display: inline-flex; align-items: center; gap: 4px; }
  .tag {
    margin-left: auto;
    font-size: var(--fs-12);
    color: var(--text-muted);
    white-space: nowrap;
  }
  /* Not pinned: Settings is also the button in the top bar, so nothing covers the page list on a short window. */
  .foot { margin-top: auto; padding-top: var(--sp-3); }
  .privacy {
    margin: var(--sp-1) var(--sp-3) 0;
    font-size: var(--fs-12);
    color: var(--text-muted);
  }

  .areas { display: none; }

  /* Icon rail: labels hidden, the data-tip flyout names the page. */
  @media (max-width: 1279px) {
    .rail { width: var(--rail-w-icon); }
    .group + .group { margin-top: 0; }
    .group-head { height: 1px; padding: 0; margin: var(--sp-2) var(--sp-2); overflow: hidden; background: var(--line-rule); }
    .group:first-child .group-head { height: 0; margin: 0; }
    .item { justify-content: center; padding: 0; }
    .label, .tag, .privacy { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; margin: 0; }
    .item:hover::after, .item:focus-visible::after {
      content: attr(data-tip);
      position: fixed;
      left: calc(var(--rail-w-icon) + var(--sp-1));
      padding: 6px var(--sp-3);
      background: var(--surface-4);
      border-radius: var(--r-1);
      box-shadow: var(--elev-2);
      font-size: var(--fs-13);
      font-weight: var(--fw-regular);
      color: var(--text-ink);
      white-space: nowrap;
      z-index: var(--z-tooltip);
    }
  }

  /* Phone: the strip lists the current area's pages; the tab bar picks the area. */
  @media (max-width: 700px) {
    .rail {
      position: sticky;
      top: 0;
      width: auto;
      height: auto;
      flex-direction: row;
      overflow-x: auto;
      overflow-y: hidden;
      scroll-snap-type: x proximity;
      padding: 0 var(--sp-2);
      scrollbar-width: none;
      border-bottom: 1px solid var(--line-rule);
      z-index: var(--z-sticky);
    }
    /* Settings stays on the top bar on a phone; the strip lists only the area's pages. */
    .group:not(.current), .group-head, .group:first-child .group-head, .privacy, .foot { display: none; }
    .group + .group { margin: 0; }
    ul { display: flex; padding: 0; }
    li { flex: none; scroll-snap-align: start; }
    .item { min-height: var(--hit); padding: 0 var(--sp-3); }
    .item[aria-current='page']::before { inset: auto var(--sp-3) 0; height: 2px; border-radius: var(--r-pill); background: var(--accent-500); }
    .item .label, .item .tag { position: static; width: auto; height: auto; clip-path: none; margin: 0; }
    .item .glyph { display: none; }
    .item .label-full { display: none; }
    .item .label-short { display: inline; }
    .item:hover::after, .item:focus-visible::after { content: none; }
    .areas {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      padding-bottom: env(safe-area-inset-bottom, 0px);
      background: var(--surface-1);
      border-top: 1px solid var(--line-rule);
      z-index: var(--z-topbar);
    }
    .tab {
      display: grid;
      justify-items: center;
      align-content: center;
      gap: 2px;
      height: var(--tabbar-h);
      min-height: var(--hit);
      color: var(--text-soft);
      text-decoration: none;
      cursor: pointer;
    }
    .tab .glyph, .tab .micro-label { color: inherit; }
    .tab[aria-current='page'] { color: var(--accent-400); }
  }
</style>
