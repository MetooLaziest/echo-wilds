const shapes = {
  camp: '<path d="m3 19 9-15 9 15ZM8 19l4-7 4 7"/>',
  spark: '<path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8ZM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z"/>',
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3m-4 0h8"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5Z"/>',
  paw: '<ellipse cx="5" cy="10" rx="1.8" ry="2.5"/><ellipse cx="10" cy="6" rx="1.7" ry="2.6"/><ellipse cx="16" cy="6.5" rx="1.7" ry="2.6"/><ellipse cx="20" cy="11" rx="1.6" ry="2.4"/><path d="M7 15c2-1.8 2.5-5 5.5-5s3.3 3.2 5.5 5c3.8 3.8.2 6.8-3 5-1.4-.7-2.8-.7-4 0-3.7 2-7.2-1-4-5Z"/>',
  radar:'<circle cx="12" cy="12" r="9"/><path d="M17 5l-5 7m5 0a5 5 0 1 1-7-4"/><circle cx="12" cy="12" r="1"/>',
  leaf:'<path d="M20 4C8 3 3 10 6 16s14 4 14-12ZM4 21l12-12"/>',
  rock:'<path d="m3 16 5-10 8-2 6 12-10 5Z"/><path d="m8 6 4 15 4-17"/>',
  drop:'<path d="M12 2C9 7 4.5 11 4.5 15a7.5 7.5 0 0 0 15 0c0-4-4.5-8-7.5-13Z"/>',
  arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',chevron:'<path d="m9 5 7 7-7 7"/>',
  plus:'<path d="M12 4v16M4 12h16"/>',pin:'<path d="M19 10c0 5-7 11-7 11s-7-6-7-11a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',
  book:'<path d="M3 5c4-1 6 0 9 2 3-2 5-3 9-2v14c-4-1-6 0-9 2-3-2-5-3-9-2ZM12 7v14"/>',
  wave:'<path d="M2 12h3V8h3v9h3V3h3v18h3V9h3v3h2"/>',
  sword:'<path d="M5 19 17 7l4-4-1 6L8 20M4 14l6 6M3 21l3-3"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2.3-3 5m0 3h.01"/>',
  download:'<path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5"/>',
  check:'<path d="m4 12 5 5L20 6"/>',shuffle:'<path d="M3 6h2c5 0 8 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 4-2 5-4m3-5c2-2 3-3 5-3h3m-3-3 3 3-3 3"/>'
};
export const icon = name => '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">' + (shapes[name] || shapes.spark) + '</svg>';
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const places = {grove:'萤光林地',crag:'琥珀山脊',tide:'月影浅滩'};
const types = {grove:['林地','leaf'],crag:['岩岭','rock'],tide:['潮汐','drop']};
export function art(monster) {
  const image = monster?.image;
  if (typeof image === 'string' && /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(image)) return image;
  return 'art/' + (Object.hasOwn(types, monster?.preset) ? monster.preset : 'grove') + '.webp';
}
export function tag(preset) {
  const [name,shape] = types[preset] ?? types.grove;
  return '<span class="tag '+escapeHtml(preset)+'">'+icon(shape)+name+'系</span>';
}
export function pageHead(kicker,title,subtitle) {
  return '<div class="pagehead"><span class="micro">'+escapeHtml(kicker)+'</span><h1>'+escapeHtml(title)+'</h1><p class="caption">'+escapeHtml(subtitle)+'</p></div>';
}
