// Agent roles, for colouring lineups. Liquipedia gives agent names only; an agent missing here (a new release) is
// still drawn, as a neutral chip, until it is added.
const ROLES = {
  duelist: ['Jett', 'Phoenix', 'Reyna', 'Raze', 'Yoru', 'Neon', 'Iso', 'Waylay'],
  initiator: ['Sova', 'Breach', 'Skye', 'KAY/O', 'Fade', 'Gekko', 'Tejo'],
  controller: ['Brimstone', 'Viper', 'Omen', 'Astra', 'Harbor', 'Clove'],
  sentinel: ['Sage', 'Cypher', 'Killjoy', 'Chamber', 'Deadlock', 'Vyse', 'Veto'],
};
const roleOf = new Map(Object.entries(ROLES).flatMap(([role, names]) => names.map((n) => [n, role])));
export const ROLE_COLOR = { duelist: '#FF7A66', initiator: '#F2C14E', controller: '#7FB8FF', sentinel: '#5FE3C0', null: '#8B98A1' };
export const agentRole = (name) => roleOf.get(name) || null;
/** Three-letter code (unique across the roster above): JET, KAY, BRI, BRE, … */
export const agentCode = (name) => String(name).replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
