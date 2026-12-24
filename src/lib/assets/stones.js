// Enchant Stone art by the stone's type enum, one picture per type, matched by the game's own file names. In
// those files the Azure stone is drawn purple and the Eldaryn stone blue, the other way round from the type
// colours in the client's config (Game/stones.md §1): that is the game's art, not a mix-up here.
import { assetUrl } from './base.js';

const FILE = { PVE_ATTACK: 'crimson', PVE_DEFENSE: 'verdant', PVP: 'azure', ULTIMATE: 'eldaryn', MYTHIC: 'mythic', OBLIVION: 'oblivion' };

export function stoneImage(typeEnum) {
  const file = FILE[typeEnum];
  return file ? assetUrl(`enchantment_stones_${file}`) : null;
}
