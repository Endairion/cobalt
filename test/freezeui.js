'use strict';
/* Frozen columns, and the comments on column headers.
   Run: node test/freezeui.js   (needs cobalt-test-pg on :15432)

   Freezing is geometry, so this measures geometry: where the cells actually
   are after the grid has been scrolled, and which element is on top there. A
   class name on a cell says the code ran; it does not say the column stayed
   put. */

const { launch, reporter, HELP } = require('./uikit');

const tabs = [{ title: 'customers', sql: 'select * from shop.customers order by id;' }];
// Three long columns on the end, so the result is far wider than the window
// whatever size the window happens to be.
const wide = [{
  title: 'wide',
  sql: "select c.*, repeat('x', 70) as pad1, repeat('y', 70) as pad2, repeat('z', 70) as pad3 from shop.customers c order by c.id;",
}];
const boot = `(async () => { ${HELP}
  document.querySelector('#btn-run').click();
  await waitFor('.grow[data-row="5"]');
  await w(400);
  return true; })()`;

const KIT = `
  const grid = () => document.querySelector('.grid');
  const left = (node) => Math.round(node.getBoundingClientRect().left);
  const right = (node) => Math.round(node.getBoundingClientRect().right);
  const head = (col) => document.querySelector('.gh[data-col="' + col + '"]');
  const pick = async (row, col, label) => {
    rightClick(cellAt(row, col));
    await w(200);
    const item = menuItem(label);
    if (!item || item.classList.contains('disabled')) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return false;
    }
    item.click();
    await w(250);
    return true;
  };
  const scrollTo = async (x) => { grid().scrollLeft = x; await w(200); };
  const key = async (k, opts = {}) => {
    grid().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
    await w(120);
  };
`;

const t = reporter();

(async () => {
  t.section('freezing the first two columns');
  {
    const r = t.ran(await launch({
      file: 'freeze.png', tabs: wide, prep: boot,
      js: `(async () => { ${HELP} ${KIT}
        const overflow = grid().scrollWidth - grid().clientWidth;
        const ok = await pick(0, 1, /Freeze the first 2 columns/);
        const at0 = { c0: left(cellAt(0, 0)), c1: left(cellAt(0, 1)), c2: left(cellAt(0, 2)), h1: left(head(1)) };
        await scrollTo(300);
        const at300 = { c0: left(cellAt(0, 0)), c1: left(cellAt(0, 1)), c2: left(cellAt(0, 2)), h1: left(head(1)) };
        // What is actually on top in the middle of the frozen column now that
        // other cells have slid in behind it.
        const box = cellAt(2, 1).getBoundingClientRect();
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        const bg = getComputedStyle(cellAt(2, 1)).backgroundColor;
        const frozenCols = [...new Set([...document.querySelectorAll('.gc.frozen')].map(n => n.dataset.col))];
        const edge = [...document.querySelectorAll('.gc.frozen-edge')].every(n => n.dataset.col === '1');
        return {
          overflow, ok, at0, at300, frozenCols, edge,
          onTop: !!top && top === cellAt(2, 1),
          bg,
          status: statusRight(),
        }; })()`,
    })).result;
    t.expect(r.overflow > 300, `the result is wide enough to scroll, or none of this means anything (overflow ${r.overflow}px)`);
    t.expect(r.ok === true, 'the cell menu offers it, counting the columns it would freeze');
    t.expect(JSON.stringify(r.frozenCols) === '["0","1"]', `two columns are frozen (got ${JSON.stringify(r.frozenCols)})`);
    t.expect(r.edge === true, 'and the last of them carries the edge');
    t.expect(r.at300 && r.at0 && r.at300.c0 === r.at0.c0 && r.at300.c1 === r.at0.c1,
      `scrolled 300px sideways, they are exactly where they were (${JSON.stringify(r.at0)} → ${JSON.stringify(r.at300)})`);
    t.expect(r.at300 && r.at300.h1 === r.at0.h1, 'and so are their headers');
    t.expect(r.at300 && r.at300.c2 === r.at0.c2 - 300, `while the next column moved the full 300 (${r.at0 && r.at0.c2} → ${r.at300 && r.at300.c2})`);
    t.expect(r.onTop === true, 'the frozen cell is what is on top there, not the one that slid in behind');
    t.expect(/^rgb\(/.test(r.bg || ''), `and its background is solid, so nothing shows through it (got ${r.bg})`);
  }

  t.section('the cursor does not hide behind the frozen columns');
  {
    const r = t.ran(await launch({
      file: 'freeze-cursor.png', tabs: wide, prep: boot,
      js: `(async () => { ${HELP} ${KIT}
        await pick(0, 1, /Freeze the first 2 columns/);
        // Out to the far end, then back to the first column that is not frozen.
        await key('End');
        const farScroll = grid().scrollLeft;
        await key('Home');
        await key('ArrowRight');
        await key('ArrowRight');
        const frozenRight = right(cellAt(0, 1));
        const cur = document.querySelector('.gc.selected');
        return {
          farScroll,
          col: cur ? cur.dataset.col : null,
          curLeft: cur ? left(cur) : null,
          frozenRight,
          scroll: grid().scrollLeft,
        }; })()`,
    })).result;
    t.expect(r.farScroll > 0, `End scrolls out to the last column (scrolled ${r.farScroll}px)`);
    t.expect(r.col === '2', `coming back lands on column three (got ${r.col})`);
    t.expect(r.curLeft >= r.frozenRight, `which is scrolled clear of the frozen ones, not underneath them (cell at ${r.curLeft}, frozen end at ${r.frozenRight})`);
  }

  t.section('unfreezing, and refusing to freeze the whole window');
  {
    const r = t.ran(await launch({
      file: 'freeze-off.png', tabs: wide, prep: boot,
      js: `(async () => { ${HELP} ${KIT}
        await pick(0, 1, /Freeze the first 2 columns/);
        rightClick(cellAt(0, 1));
        await w(200);
        const onEdge = menuLabels();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await w(100);
        rightClick(cellAt(0, 0));
        await w(200);
        const inside = menuLabels();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await w(100);
        await pick(0, 1, /Unfreeze columns/);
        const afterOff = document.querySelectorAll('.gc.frozen, .gh.frozen').length;
        await scrollTo(200);
        const moved = left(cellAt(0, 0));
        await scrollTo(0);
        const home = left(cellAt(0, 0));
        // Ten of eleven columns will not fit, and must not be frozen.
        const tooMany = await pick(0, 9, /Freeze the first 10 columns/);
        const afterRefusal = document.querySelectorAll('.gc.frozen').length;
        return { onEdge, inside, afterOff, scrolls: home - moved, tooMany, afterRefusal, status: statusRight() }; })()`,
    })).result;
    t.expect((r.onEdge || []).includes('Unfreeze columns') && !(r.onEdge || []).some((x) => /^Freeze/.test(x)),
      `on the frozen edge the menu offers to undo it (got ${JSON.stringify((r.onEdge || []).filter((x) => /reeze/.test(x)))})`);
    t.expect((r.inside || []).includes('Freeze this column') && (r.inside || []).includes('Unfreeze columns'),
      `elsewhere it offers both a different freeze and none (got ${JSON.stringify((r.inside || []).filter((x) => /reeze/.test(x)))})`);
    t.expect(r.afterOff === 0, `unfreezing leaves nothing frozen (got ${r.afterOff})`);
    t.expect(r.scrolls === 200, `and the first column scrolls away again like any other (moved ${r.scrolls}px)`);
    t.expect(r.tooMany === true && r.afterRefusal === 0, 'freezing nearly every column is refused');
    t.expect(/too wide to freeze/.test(r.status || ''), `with the reason (got ${JSON.stringify(r.status)})`);
  }

  t.section('a column with a comment in the schema says so on its header');
  {
    const r = t.ran(await launch({
      file: 'freeze-notes.png', tabs, prep: boot,
      js: `(async () => { ${HELP} ${KIT}
        const names = [...document.querySelectorAll('.gh[data-col] .gh-name')].map(n => n.textContent.trim());
        const balance = head(names.indexOf('balance'));
        const email = head(names.indexOf('email'));
        return {
          balanceTitle: balance.title,
          balanceMark: !!balance.querySelector('.gh-note'),
          emailTitle: email.title,
          emailMark: !!email.querySelector('.gh-note'),
          marks: document.querySelectorAll('.gh-note').length,
          // A name is cut off when it is wider than the room it was given.
          cut: [...document.querySelectorAll('.gh[data-col] .gh-name')]
            .filter(n => n.scrollWidth > n.clientWidth).map(n => n.textContent.trim()),
        }; })()`,
    })).result;
    t.expect(/Store credit, in the account currency/.test(r.balanceTitle || ''),
      `hovering it gives the comment (got ${JSON.stringify(r.balanceTitle)})`);
    t.expect(/^balance · numeric/.test(r.balanceTitle || ''), 'after the name and type, which were already there');
    t.expect(r.balanceMark === true, 'and a mark shows there is something to hover for');
    t.expect(r.emailMark === false && !/\n/.test(r.emailTitle || ''), 'a column without one has neither');
    t.expect(r.marks === 1, `only the one column in this table is marked (got ${r.marks})`);
    // The mark, like the PK and FK badges, takes room the column has to have:
    // otherwise the thing it annotates is the thing it pushes out of view.
    t.expect(JSON.stringify(r.cut) === '[]', `and no header's name is cut short to fit its badges (cut: ${JSON.stringify(r.cut)})`);
  }

  t.done();
})();
