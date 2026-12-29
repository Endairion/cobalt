'use strict';
/* The cell menu's filter verbs: exclude this value, is null, is not null,
   contains — beside the "filter by this value" that was already there.
   Run: node test/filterverbsui.js   (needs cobalt-test-pg on :15432) */

const { launch, sql, reporter, HELP } = require('./uikit');

const boot = `(async () => { ${HELP}
  document.querySelector('#btn-run').click();
  await waitFor('.grow[data-row="2"]');
  await w(400);
  return true; })()`;

const KIT = `
  const ids = () => [...document.querySelectorAll('.grow')]
    .map(r => r.querySelector('.gc[data-col="0"]').textContent).map(Number).sort((a, b) => a - b);
  const filterText = () => document.querySelector('#fb-input').value;
  /* Wait for the grid to settle on a new set of rows after a filter. */
  const settled = async (before) => {
    for (let i = 0; i < 30; i++) {
      await w(150);
      const now = JSON.stringify(ids());
      if (now !== before && !/Running|Filtering/.test(document.querySelector('#status-left').textContent)) return;
    }
  };
  const verb = async (row, col, label) => {
    const before = JSON.stringify(ids());
    rightClick(cellAt(row, col));
    await w(200);
    if (!await openSub(/^Filter$/)) return false;
    const item = menuItem(label);
    if (!item || item.classList.contains('disabled')) return false;
    item.click();
    await settled(before);
    return true;
  };
  const clear = async () => {
    const before = JSON.stringify(ids());
    document.querySelector('[data-fb="clear"]').click();
    await settled(before);
  };
  const rowOf = (id) => ids().indexOf(id);
`;

const t = reporter();

(async () => {
  await sql('drop table if exists shop.tmp_fv');
  await sql('create table shop.tmp_fv (id integer primary key, status text)');
  await sql(`insert into shop.tmp_fv values
    (1, 'paid'), (2, 'pending'), (3, null), (4, 'Paid in full'), (5, '50%'), (6, '50 percent')`);

  const tabs = [{ title: 'fv', sql: 'select id, status from shop.tmp_fv order by id;' }];

  t.section('excluding a value');
  {
    const r = t.ran(await launch({
      file: 'fv-exclude.png', tabs, prep: boot,
      js: `(async () => { ${HELP} ${KIT}
        const ok = await verb(0, 1, /Exclude this value/);
        return { ok, ids: ids(), filter: filterText(), pill: !!document.querySelector('.pill.on') }; })()`,
    })).result;
    t.expect(r.ok === true, 'it is in the Filter submenu');
    t.expect(JSON.stringify(r.ids) === '[2,3,4,5,6]',
      `everything but "paid" — including the row with no status at all (got ${JSON.stringify(r.ids)})`);
    t.expect(r.filter === "(status <> 'paid' or status is null)",
      `and the box shows the condition, to read or change (got ${JSON.stringify(r.filter)})`);
    t.expect(r.pill === true, 'with the grid marked as filtered');
  }

  t.section('is null, is not null');
  {
    const r = t.ran(await launch({
      file: 'fv-null.png', tabs, prep: boot,
      js: `(async () => { ${HELP} ${KIT}
        const a = await verb(0, 1, /^Is null$/);
        const nulls = ids();
        const nullFilter = filterText();
        await clear();
        const b = await verb(0, 1, /^Is not null$/);
        return { a, b, nulls, nullFilter, filled: ids(), filledFilter: filterText() }; })()`,
    })).result;
    t.expect(r.a && JSON.stringify(r.nulls) === '[3]', `is null finds the one row (got ${JSON.stringify(r.nulls)})`);
    t.expect(r.nullFilter === 'status is null', `as ${JSON.stringify(r.nullFilter)}`);
    t.expect(r.b && JSON.stringify(r.filled) === '[1,2,4,5,6]', `is not null finds the rest (got ${JSON.stringify(r.filled)})`);
  }

  t.section('a NULL cell: the value verbs step aside, the null ones do not');
  {
    const r = t.ran(await launch({
      file: 'fv-nullcell.png', tabs, prep: boot,
      js: `(async () => { ${HELP} ${KIT}
        rightClick(cellAt(2, 1));
        await w(200);
        const byValue = menuItem(/Filter by this value/).classList.contains('disabled');
        await openSub(/^Filter$/);
        const exclude = menuItem(/Exclude this value/).classList.contains('disabled');
        const isNull = menuItem(/^Is null$/).classList.contains('disabled');
        return { byValue, exclude, isNull }; })()`,
    })).result;
    t.expect(r.byValue === true && r.exclude === true, 'there is no value to filter by or exclude');
    t.expect(r.isNull === false, 'but "is null" is exactly the question to ask of it');
  }

  t.section('contains');
  {
    const r = t.ran(await launch({
      file: 'fv-contains.png', tabs, prep: boot,
      js: `(async () => { ${HELP} ${KIT}
        const ask = async (row, text) => {
          const before = JSON.stringify(ids());
          rightClick(cellAt(row, 1));
          await w(200);
          await openSub(/^Filter$/);
          menuItem(/Contains/).click();
          const box = await waitFor('.form-modal [data-key="text"]', 12);
          if (!box) return null;
          const offered = box.value;
          box.value = text;
          document.querySelector('.form-modal [data-form="yes"]').click();
          await settled(before);
          return offered;
        };
        const offered = await ask(0, 'PAID');
        const anyCase = ids();
        const filter = filterText();
        await clear();
        await ask(0, '50%');
        const literal = ids();
        return { offered, anyCase, filter, literal }; })()`,
    })).result;
    t.expect(r.offered === 'paid', `the box opens on the value that was clicked (got ${JSON.stringify(r.offered)})`);
    t.expect(JSON.stringify(r.anyCase) === '[1,4]', `it matches in any case (got ${JSON.stringify(r.anyCase)})`);
    t.expect(r.filter === "status::text ilike '%PAID%'", `as ${JSON.stringify(r.filter)}`);
    t.expect(JSON.stringify(r.literal) === '[5]',
      `and "50%" finds 50%, not everything starting with 50 (got ${JSON.stringify(r.literal)})`);
  }

  t.section('conditions add up rather than replacing each other');
  {
    const r = t.ran(await launch({
      file: 'fv-stack.png', tabs, prep: boot,
      js: `(async () => { ${HELP} ${KIT}
        await verb(0, 1, /Exclude this value/);          // not "paid"
        await verb(0, 1, /^Is not null$/);               // and has a status
        return { ids: ids(), filter: filterText() }; })()`,
    })).result;
    t.expect(JSON.stringify(r.ids) === '[2,4,5,6]', `both hold at once (got ${JSON.stringify(r.ids)})`);
    t.expect(r.filter === "(status <> 'paid' or status is null) and status is not null",
      `joined with and (got ${JSON.stringify(r.filter)})`);
  }

  t.section('a result that cannot be filtered does not offer to be');
  {
    const r = t.ran(await launch({
      file: 'fv-unpaged.png',
      // Two statements run as a script, so neither result is paged, and a
      // filter has nothing to wrap.
      tabs: [{ title: 'two', sql: 'select 1 as a;\nselect id, status from shop.tmp_fv order by id;' }],
      prep: `(async () => { ${HELP}
        for (let i = 0; i < 48 && !document.querySelectorAll('.tree-row.rel').length; i++) await w(250);
        document.querySelector('#btn-run-all').click();
        await waitFor('.grow[data-row="0"]');
        await w(400);
        return true; })()`,
      js: `(async () => { ${HELP}
        rightClick(cellAt(0, 0));
        await w(200);
        return {
          filter: menuItem(/^Filter$/).classList.contains('disabled'),
          byValue: menuItem(/Filter by this value/).classList.contains('disabled'),
          copy: !menuItem(/Copy value/).classList.contains('disabled'),
        }; })()`,
    })).result;
    t.expect(r.filter === true && r.byValue === true, 'the filter items are greyed out');
    t.expect(r.copy === true, 'and everything else on the menu still works');
  }

  await sql('drop table if exists shop.tmp_fv');
  t.done();
})();
