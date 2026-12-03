import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import {
  BarList,
  CalendarHeatmap,
  CamelotWheel,
  ColumnChart,
  Donut,
  RadialClock,
  RankChip,
  Sparkline,
  WeekHeatmap,
} from './index';

const headers: [string, string] = ['Category', 'Value'];

function tableRows(container: HTMLElement) {
  return [...container.querySelectorAll('tbody tr')].map((tr) => [
    tr.querySelector('th')?.textContent,
    tr.querySelector('td')?.textContent,
  ]);
}

describe('instant tooltips', () => {
  const data = [
    { label: 'Mon', value: 3 },
    { label: 'Tue', value: 5 },
  ];

  it('shows the text of the hovered element at once and hides it when the pointer leaves', () => {
    const { container } = render(<ColumnChart label="Weekday" tableHeaders={headers} data={data} />);
    const tip = container.querySelector('figure > div[aria-hidden="true"]') as HTMLElement;
    expect(tip.style.display).toBe('none');

    fireEvent.pointerMove(container.querySelectorAll('rect')[1], { clientX: 40, clientY: 30 });
    expect(tip.style.display).toBe('block');
    expect(tip.textContent).toBe('Tue: 5');

    fireEvent.pointerLeave(container.querySelector('figure')!);
    expect(tip.style.display).toBe('none');
  });

  it('hides the tooltip over parts of the chart that carry none', () => {
    const { container } = render(<ColumnChart label="Weekday" tableHeaders={headers} data={data} />);
    const tip = container.querySelector('figure > div[aria-hidden="true"]') as HTMLElement;
    fireEvent.pointerMove(container.querySelectorAll('rect')[0], { clientX: 10, clientY: 10 });
    expect(tip.style.display).toBe('block');
    fireEvent.pointerMove(container.querySelector('line')!, { clientX: 10, clientY: 10 });
    expect(tip.style.display).toBe('none');
  });

  it('does not rely on the native title attribute, which waits before showing', () => {
    const { container } = render(<ColumnChart label="Weekday" tableHeaders={headers} data={data} />);
    expect(container.querySelector('title')).toBeNull();
  });
});

describe('shared chart behaviour', () => {
  it('hides the drawing from assistive tech and exposes the data as a captioned table', () => {
    const { container } = render(
      <ColumnChart label="Listening by weekday" tableHeaders={headers} data={[{ label: 'Mon', value: 3 }]} />,
    );
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const table = screen.getByRole('table', { name: 'Listening by weekday' });
    // Hidden through a wrapper: `sr-only` on the table itself would not shrink it.
    expect(table.parentElement?.classList.contains('sr-only')).toBe(true);
    expect(within(table).getByRole('columnheader', { name: 'Value' })).not.toBeNull();
  });
});

describe('ColumnChart', () => {
  it('scales bars to the largest value and formats tooltips and table values', () => {
    const { container } = render(
      <ColumnChart
        label="Weekday"
        tableHeaders={headers}
        data={[
          { label: 'Mon', value: 10 },
          { label: 'Tue', value: 5 },
          { label: 'Wed', value: 0 },
        ]}
        formatValue={(v) => `${v} min`}
      />,
    );
    const heights = [...container.querySelectorAll('rect')].map((r) => Number(r.getAttribute('height')));
    expect(heights[0]).toBeGreaterThan(heights[1]);
    expect(heights[1]).toBeCloseTo(heights[0] / 2);
    expect(heights[2]).toBe(0);
    expect(container.querySelector('rect')?.getAttribute('data-tip')).toBe('Mon: 10 min');
    expect(tableRows(container)[1]).toEqual(['Tue', '5 min']);
  });

  it('dims everything but the highlighted column and can thin out axis labels', () => {
    const data = Array.from({ length: 6 }, (_, i) => ({ label: `L${i}`, value: i + 1 }));
    const { container } = render(
      <ColumnChart label="x" tableHeaders={headers} data={data} highlightIndex={2} labelEvery={2} />,
    );
    const opacities = [...container.querySelectorAll('rect')].map((r) => r.getAttribute('fill-opacity'));
    expect(opacities.filter((o) => o === '0.9')).toHaveLength(1);
    expect(opacities[2]).toBe('0.9');
    expect(container.querySelectorAll('svg text')).toHaveLength(3);
  });

  it('writes a compact value above each bar that has room for it', () => {
    const { container } = render(
      <ColumnChart
        label="Decades"
        tableHeaders={headers}
        data={[
          { label: '1990s', value: 5 },
          { label: '2000s', value: 0 },
          { label: '2010s', value: 4210 },
        ]}
        formatBarLabel={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}K` : String(v))}
        caption="Bar height = plays"
      />,
    );
    const texts = [...container.querySelectorAll('svg text')].map((t) => t.textContent);
    expect(texts).toContain('5');
    expect(texts).toContain('4.2K');
    // An empty bar gets no "0" over it.
    expect(texts.filter((t) => t === '0')).toHaveLength(0);
    expect(container.textContent).toContain('Bar height = plays');
  });

  it('leaves out the value of a bar too narrow for it and keeps it in the tooltip', () => {
    const data = Array.from({ length: 40 }, (_, i) => ({ label: String(i), value: 1000 + i }));
    const { container } = render(
      <ColumnChart label="Crowded" tableHeaders={headers} data={data} formatBarLabel={(v) => String(v)} labelEvery={50} />,
    );
    expect([...container.querySelectorAll('svg text')].map((t) => t.textContent)).not.toContain('1000');
    expect(container.querySelectorAll('rect')[0].getAttribute('data-tip')).toBe('0: 1000');
  });

  it('draws no values over the bars unless asked to', () => {
    const { container } = render(<ColumnChart label="Weekday" tableHeaders={headers} data={[{ label: 'Mon', value: 3 }]} labelEvery={2} />);
    expect(container.querySelectorAll('svg text')).toHaveLength(1);
  });

  it('draws nothing but the baseline for an empty series', () => {
    const { container } = render(<ColumnChart label="x" tableHeaders={headers} data={[]} />);
    expect(container.querySelectorAll('rect')).toHaveLength(0);
  });
});

describe('RadialClock', () => {
  it('draws 24 hours and highlights the busiest one', () => {
    const byHour = Array.from({ length: 24 }, () => 0);
    byHour[22] = 90;
    byHour[8] = 30;
    const { container } = render(<RadialClock label="Clock" tableHeaders={headers} byHour={byHour} />);
    const paths = [...container.querySelectorAll('path')];
    expect(paths).toHaveLength(24);
    expect(paths[22].getAttribute('fill-opacity')).toBe('1');
    expect(paths[8].getAttribute('fill-opacity')).toBe('0.5');
    expect(paths[0].getAttribute('fill-opacity')).toBe('0.12');
    expect(paths[22].getAttribute('data-tip')).toBe('22:00: 90');
    expect(tableRows(container)).toHaveLength(24);
  });

  it('writes the peak hour in the middle of the ring', () => {
    const byHour = Array.from({ length: 24 }, (_, h) => (h === 16 ? 5 : 1));
    const { container } = render(
      <RadialClock label="Clock" tableHeaders={headers} byHour={byHour} centerLabel="16:00" centerCaption="Peak hour" />,
    );
    const texts = [...container.querySelectorAll('svg text')].map((t) => t.textContent);
    expect(texts).toEqual(expect.arrayContaining(['16:00', 'Peak hour']));
  });

  it('draws in white with stronger bars on a vivid background', () => {
    const byHour = Array.from({ length: 24 }, (_, h) => (h === 16 ? 5 : h === 3 ? 0 : 1));
    const { container } = render(
      <RadialClock label="Clock" tableHeaders={headers} byHour={byHour} centerLabel="16:00" centerCaption="Peak hour" onColour />,
    );
    const paths = [...container.querySelectorAll('path')];
    expect(paths[1].getAttribute('fill-opacity')).toBe('0.6');
    expect(paths[3].getAttribute('fill-opacity')).toBe('0.2');
    const texts = [...container.querySelectorAll('svg text')];
    expect(texts.every((t) => t.classList.contains('fill-white'))).toBe(true);
  });

  it('keeps the hour labels inside the drawing', () => {
    const { container } = render(<RadialClock label="Clock" tableHeaders={headers} byHour={Array.from({ length: 24 }, () => 1)} />);
    const [minX, minY, width, height] = container.querySelector('svg')!.getAttribute('viewBox')!.split(' ').map(Number);
    for (const text of container.querySelectorAll('svg text')) {
      const x = Number(text.getAttribute('x'));
      const y = Number(text.getAttribute('y'));
      expect(x).toBeGreaterThan(minX + 4);
      expect(x).toBeLessThan(minX + width - 4);
      expect(y).toBeGreaterThan(minY + 4);
      expect(y).toBeLessThan(minY + height - 4);
    }
  });

  it('prefers an explicit peak hour', () => {
    const byHour = Array.from({ length: 24 }, (_, h) => (h === 3 ? 10 : 1));
    const { container } = render(<RadialClock label="Clock" tableHeaders={headers} byHour={byHour} peakHour={10} />);
    expect([...container.querySelectorAll('path')][10].getAttribute('fill-opacity')).toBe('1');
  });
});

describe('WeekHeatmap', () => {
  it('renders 7 x 24 cells with intensity by value and weekday names in the table', () => {
    const cells = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    cells[0][9] = 100;
    cells[6][23] = 25;
    const days = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
    const { container } = render(
      <WeekHeatmap label="Week" tableHeaders={headers} cells={cells} weekdayLabels={days} />,
    );
    const cellEls = [...container.querySelectorAll<HTMLElement>('[data-tip]')];
    expect(cellEls).toHaveLength(168);
    expect(cellEls[9].style.getPropertyValue('--heat')).toBe('100%');
    expect(cellEls[6 * 24 + 23].style.getPropertyValue('--heat')).toBe('30%');
    expect(cellEls[0].style.getPropertyValue('--heat')).toBe('8%');
    expect(cellEls[9].getAttribute('data-tip')).toBe('Mo 09:00: 100');
    expect(tableRows(container)[9]).toEqual(['Mo 09:00', '100']);
  });
});

describe('CalendarHeatmap', () => {
  it('draws one cell per day of the range and treats missing days as silent', () => {
    const { container } = render(
      <CalendarHeatmap
        label="Calendar"
        tableHeaders={headers}
        start="2024-03-01"
        end="2024-03-31"
        days={[
          { date: '2024-03-05', ms: 600 },
          { date: '2024-03-06', ms: 100 },
        ]}
      />,
    );
    const rects = [...container.querySelectorAll('rect')];
    expect(rects).toHaveLength(31);
    expect(rects[4].getAttribute('fill-opacity')).toBe('1');
    expect(rects[5].getAttribute('fill-opacity')).toBe('0.3');
    expect(rects[0].getAttribute('fill-opacity')).toBe('0.08');
    expect(rects[4].getAttribute('data-tip')).toBe('2024-03-05: 600');
  });

  it('keeps the cells small for a short range instead of stretching them', () => {
    const { container } = render(
      <CalendarHeatmap label="c" tableHeaders={headers} start="2024-03-01" end="2024-03-31" days={[]} />,
    );
    // March 2024 spans five week columns.
    expect(container.querySelector('svg')!.style.maxWidth).toBe('130px');
  });

  it('labels weekdays and months and explains the shading with a legend', () => {
    const { container } = render(
      <CalendarHeatmap
        label="c"
        tableHeaders={headers}
        start="2024-02-20"
        end="2024-04-10"
        days={[]}
        weekdayLabels={['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']}
        monthLabel={(date) => ({ '02': 'Feb', '03': 'Mar', '04': 'Apr' })[date.slice(5, 7)] ?? ''}
        legend={{ less: 'Less', more: 'More' }}
      />,
    );
    const texts = [...container.querySelectorAll('svg text')].map((t) => t.textContent);
    expect(texts).toEqual(expect.arrayContaining(['Mar', 'Apr', 'Mo', 'We', 'Fr']));
    expect(texts).not.toContain('Tu');
    // February is only a few days long here, so March takes over its label.
    expect(texts).not.toContain('Feb');
    expect(container.textContent).toContain('Less');
    expect(container.textContent).toContain('More');
  });

  it('draws the days outside the active range as faint grey squares without values', () => {
    const { container } = render(
      <CalendarHeatmap
        label="c"
        tableHeaders={headers}
        start="2024-03-01"
        end="2024-03-31"
        activeFrom="2024-03-01"
        activeTo="2024-03-10"
        days={[{ date: '2024-03-05', ms: 600 }]}
      />,
    );
    const rects = [...container.querySelectorAll('rect')];
    expect(rects).toHaveLength(31);
    const future = rects.filter((r) => r.classList.contains('fill-fg-muted'));
    expect(future).toHaveLength(21);
    expect(future.every((r) => r.getAttribute('data-tip') === null && r.getAttribute('fill-opacity') === '0.1')).toBe(true);
    expect(rects[9].classList.contains('fill-fg-muted')).toBe(false);
    expect(rects[10].classList.contains('fill-fg-muted')).toBe(true);
  });

  it('words the tooltip with the given date formatter', () => {
    const { container } = render(
      <CalendarHeatmap
        label="c"
        tableHeaders={headers}
        start="2024-03-01"
        end="2024-03-31"
        days={[{ date: '2024-03-05', ms: 600 }]}
        formatDay={(date) => `Day ${date.slice(8)}`}
      />,
    );
    expect([...container.querySelectorAll('rect')][4].getAttribute('data-tip')).toBe('Day 05: 600');
  });

  it('draws no labels or legend unless asked to', () => {
    const { container } = render(
      <CalendarHeatmap label="c" tableHeaders={headers} start="2024-03-01" end="2024-03-31" days={[]} />,
    );
    expect(container.querySelectorAll('svg text')).toHaveLength(0);
    expect(container.textContent).not.toContain('Less');
  });

  it('renders no cells for an invalid range', () => {
    const { container } = render(
      <CalendarHeatmap label="c" tableHeaders={headers} start="2024-03-10" end="2024-03-01" days={[]} />,
    );
    expect(container.querySelectorAll('rect')).toHaveLength(0);
  });
});

describe('Donut', () => {
  it('draws a slice per positive value with percentages and cycles tones', () => {
    const { container } = render(
      <Donut
        label="Formats"
        tableHeaders={headers}
        data={[
          { label: 'FLAC', value: 75 },
          { label: 'MP3', value: 0 },
          { label: 'OGG', value: 25 },
        ]}
        tones={['cyan']}
        centerLabel="3 h"
      />,
    );
    const paths = [...container.querySelectorAll('path')];
    expect(paths).toHaveLength(2);
    expect(paths[0].getAttribute('data-tip')).toBe('FLAC: 75 (75%)');
    expect(paths[1].classList.contains('text-accent-cyan')).toBe(true);
    expect(container.querySelector('svg text')?.textContent).toBe('3 h');
    expect(tableRows(container)).toHaveLength(3);
  });

  it('lists every slice in a legend with its value and share', () => {
    const { container } = render(
      <Donut
        label="Formats"
        tableHeaders={headers}
        data={[
          { label: 'FLAC', value: 900 },
          { label: 'MP3', value: 99 },
          { label: 'WAV', value: 1 },
        ]}
        formatValue={(v) => `${v} min`}
      />,
    );
    const rows = [...container.querySelectorAll('ul li')].map((li) => li.textContent);
    expect(rows).toEqual(['FLAC900 min90%', 'MP399 min10%', 'WAV1 min<1%']);
  });

  it('merges the smallest slices into a gray "other" entry when given a name for it', () => {
    const data = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((label, i) => ({ label, value: 70 - i * 10 }));
    const { container } = render(
      <Donut label="Genres" tableHeaders={headers} data={data} tones={['pink', 'cyan', 'green']} otherLabel="Other" />,
    );
    const paths = [...container.querySelectorAll('path')];
    expect(paths).toHaveLength(4);
    expect(paths[3].getAttribute('data-tip')).toBe('Other: 100 (36%)');
    expect(paths[3].classList.contains('text-fg-muted')).toBe(true);
    // Every input row stays in the table for screen readers.
    expect(tableRows(container)).toHaveLength(7);
  });

  it('adds a remainder given from outside to "other" and to the table', () => {
    const { container } = render(
      <Donut label="Genres" tableHeaders={headers} data={[{ label: 'A', value: 75 }]} otherLabel="Other" otherValue={25} />,
    );
    const paths = [...container.querySelectorAll('path')];
    expect(paths[1].getAttribute('data-tip')).toBe('Other: 25 (25%)');
    expect(tableRows(container)).toHaveLength(2);
  });

  it('shows an empty ring when there is nothing to split', () => {
    const { container } = render(<Donut label="d" tableHeaders={headers} data={[{ label: 'A', value: 0 }]} />);
    expect(container.querySelectorAll('path')).toHaveLength(0);
    expect(container.querySelectorAll('circle')).toHaveLength(1);
  });

  it('draws callout labels next to slices that are large enough when sliceLabels is enabled', () => {
    const { container } = render(
      <Donut
        label="Genres"
        tableHeaders={headers}
        sliceLabels
        data={[
          { label: 'J-Pop', value: 60 },
          { label: 'Rock', value: 36 },
          { label: 'Ambient', value: 4 },
        ]}
      />,
    );
    const texts = [...container.querySelectorAll('svg text')].map((el) => el.textContent);
    expect(texts).toEqual(['J-Pop 60%', 'Rock 36%']);
  });
});

describe('Sparkline', () => {
  it('connects the points and marks each one with a tooltip', () => {
    const { container } = render(
      <Sparkline label="Growth" tableHeaders={headers} values={[1, 4, 2]} categories={['Jan', 'Feb', 'Mar']} />,
    );
    expect(container.querySelector('polyline')?.getAttribute('points')?.split(' ')).toHaveLength(3);
    expect(container.querySelectorAll('circle')).toHaveLength(3);
    expect(container.querySelectorAll('circle')[1].getAttribute('data-tip')).toBe('Feb: 4');
    expect(tableRows(container)).toEqual([
      ['Jan', '1'],
      ['Feb', '4'],
      ['Mar', '2'],
    ]);
  });

  it('writes the first and the last point under the line when asked to', () => {
    const { container } = render(
      <Sparkline label="Growth" tableHeaders={headers} values={[100, 250, 400]} categories={['Jan', 'Feb', 'Mar']} showEnds />,
    );
    const ends = container.querySelector('figure > div[aria-hidden="true"]:not([style])');
    expect(ends?.textContent).toContain('Jan · 100');
    expect(ends?.textContent).toContain('Mar · 400');
  });

  it('draws no line for a single point or an empty series', () => {
    const single = render(<Sparkline label="s" tableHeaders={headers} values={[3]} categories={['Jan']} />);
    expect(single.container.querySelector('polyline')).toBeNull();
    expect(single.container.querySelectorAll('circle')).toHaveLength(1);
    const empty = render(<Sparkline label="e" tableHeaders={headers} values={[]} categories={[]} />);
    expect(empty.container.querySelectorAll('circle')).toHaveLength(0);
  });
});

describe('CamelotWheel', () => {
  it('shades the played keys, merges duplicates and ignores unknown notations', () => {
    const { container } = render(
      <CamelotWheel
        label="Keys"
        tableHeaders={headers}
        keys={[
          { key: '8B', plays: 6 },
          { key: '8b', plays: 4 },
          { key: '5A', plays: 5 },
          { key: 'C major', plays: 99 },
        ]}
      />,
    );
    expect(container.querySelectorAll('path')).toHaveLength(24);
    expect(tableRows(container)).toEqual([
      ['8B', '10'],
      ['5A', '5'],
    ]);
    const titles = [...container.querySelectorAll('[data-tip]')].map((t) => t.getAttribute('data-tip'));
    expect(titles).toContain('8B: 10');
    expect(titles).toContain('1A: 0');
  });
});

describe('CamelotWheel legend', () => {
  const legend = { less: 'Less', more: 'More', rings: 'Outer: major', top: 'Most played' };

  it('names the most played keys and explains the rings and the shading', () => {
    const { container } = render(
      <CamelotWheel
        label="Keys"
        tableHeaders={headers}
        legend={legend}
        keys={[
          { key: '8B', plays: 900 },
          { key: '8A', plays: 520 },
          { key: '4A', plays: 330 },
          { key: '1B', plays: 10 },
        ]}
      />,
    );
    const text = container.textContent ?? '';
    expect(text).toContain('Most played');
    expect(text).toContain('8B · 900');
    expect(text).toContain('4A · 330');
    // Only the top three are written out.
    expect(text).not.toContain('1B · 10');
    expect(text).toContain('Outer: major');
    expect(text).toContain('Less');
  });

  it('outlines the label of a played key, so it stays readable on a bright slice', () => {
    const { container } = render(
      <CamelotWheel label="Keys" tableHeaders={headers} keys={[{ key: '8B', plays: 10 }]} />,
    );
    const labels = [...container.querySelectorAll('svg text')];
    const played = labels.find((t) => t.textContent === '8B')!;
    const empty = labels.find((t) => t.textContent === '1B')!;
    expect(played.getAttribute('stroke-width')).not.toBe('0');
    expect(played.getAttribute('paint-order')).toBe('stroke');
    expect(empty.getAttribute('stroke-width')).toBe('0');
  });
});

describe('BarList', () => {
  const labels = { new: 'NEW', up: (n: number) => `up ${n}`, down: (n: number) => `down ${n}`, same: 'same' };

  it('lists ranked rows with bars relative to the largest value', () => {
    const { container } = render(
      <BarList
        label="Top tracks"
        items={[
          { key: 1, label: 'First', sublabel: 'Artist', value: 8, display: '8 plays' },
          { key: 2, label: 'Second', value: 2, display: '2 plays' },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: 'Top tracks' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toBe('1FirstArtist8 plays');
    const widths = [...container.querySelectorAll<HTMLElement>('li span[style]')].map((el) => el.style.width);
    expect(widths).toEqual(['100%', '25%']);
  });

  it('reserves a thumbnail slot for every row once any row has a cover', () => {
    const { container } = render(
      <BarList
        label="Albums"
        items={[
          { key: 'a', label: 'With', value: 1, display: '1', coverUrl: 'auralune-media://cover/1' },
          { key: 'b', label: 'Without', value: 1, display: '1' },
        ]}
      />,
    );
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(container.querySelectorAll('li > div > span.size-9, li > div > img.size-9')).toHaveLength(2);
  });

  it('renders row actions outside the selectable row', () => {
    const onSelect = vi.fn();
    render(
      <BarList
        label="Tracks"
        onSelect={onSelect}
        items={[{ key: 1, label: 'A', value: 1, display: '1', actions: <button type="button">Play</button> }]}
      />,
    );
    const play = screen.getByRole('button', { name: 'Play' });
    expect(play.parentElement?.closest('button')).toBeNull();
    fireEvent.click(play);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('shows rank chips only when there is a comparison and reports selection', () => {
    const onSelect = vi.fn();
    render(
      <BarList
        label="Artists"
        rankChipLabels={labels}
        onSelect={onSelect}
        items={[
          { key: 'x', label: 'Up', value: 3, display: '3', movement: { kind: 'up', by: 2 } },
          { key: 'y', label: 'Fresh', value: 2, display: '2', movement: { kind: 'new' } },
          { key: 'z', label: 'Flat', value: 1, display: '1', movement: { kind: 'none' } },
        ]}
      />,
    );
    expect(screen.getByLabelText('up 2')).not.toBeNull();
    expect(screen.getByText('NEW')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Fresh/ }));
    expect(onSelect).toHaveBeenCalledWith('y');
  });
});

describe('RankChip', () => {
  const labels = { new: 'NEW', up: (n: number) => `up ${n}`, down: (n: number) => `down ${n}`, same: 'same' };

  it('renders each movement and nothing for none', () => {
    const { container, rerender } = render(<RankChip movement={{ kind: 'down', by: 3 }} labels={labels} />);
    expect(screen.getByLabelText('down 3').textContent).toBe('3');
    rerender(<RankChip movement={{ kind: 'same' }} labels={labels} />);
    expect(screen.getByLabelText('same')).not.toBeNull();
    rerender(<RankChip movement={{ kind: 'none' }} labels={labels} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('hover and entrance', () => {
  it('marks a chart as seen at once when it cannot observe scrolling, and sets its hover style', () => {
    const { container } = render(<ColumnChart label="x" tableHeaders={headers} data={[{ label: 'a', value: 1 }]} />);
    const frame = container.querySelector('figure')!;
    expect(frame.classList.contains('chart-frame')).toBe(true);
    expect(frame.hasAttribute('data-in-view')).toBe(true);
    expect(frame.getAttribute('data-hover')).toBe('spotlight');
  });

  it('staggers the clock bars hour by hour', () => {
    const { container } = render(
      <RadialClock label="Clock" tableHeaders={headers} byHour={Array.from({ length: 24 }, () => 1)} />,
    );
    const paths = [...container.querySelectorAll<SVGPathElement>('path')];
    expect(paths.every((p) => p.classList.contains('chart-mark-radial'))).toBe(true);
    expect(paths.map((p) => p.style.getPropertyValue('--i'))).toEqual(paths.map((_, hour) => String(hour)));
  });

  it('grows columns from the baseline in order', () => {
    const data = [
      { label: 'a', value: 1 },
      { label: 'b', value: 2 },
    ];
    const { container } = render(<ColumnChart label="x" tableHeaders={headers} data={data} />);
    const rects = [...container.querySelectorAll('rect')];
    expect(rects.every((r) => r.classList.contains('chart-mark-grow-y'))).toBe(true);
    const groups = [...container.querySelectorAll<SVGGElement>('svg > g')];
    expect(groups.map((g) => g.style.getPropertyValue('--i'))).toEqual(['0', '1']);
  });

  it('lights only the hovered cell on dense grids', () => {
    const cells = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 1));
    const { container } = render(
      <WeekHeatmap label="Week" tableHeaders={headers} cells={cells} weekdayLabels={['a', 'b', 'c', 'd', 'e', 'f', 'g']} />,
    );
    expect(container.querySelector('figure')!.getAttribute('data-hover')).toBe('lift');
  });
});
