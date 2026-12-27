import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CoverPoster } from './Poster';

const sources = (container: HTMLElement) => [...container.querySelectorAll('img')].map((img) => img.getAttribute('src'));
const fail = (container: HTMLElement) => fireEvent.error(container.querySelector('img')!);

describe('CoverPoster', () => {
  it('puts the next cover in place of one that does not exist', () => {
    const { container } = render(<CoverPoster lead="Lead" covers={['a', 'b', 'c', 'd', 'e']}>Name</CoverPoster>);
    expect(sources(container)).toEqual(['a', 'b', 'c', 'd']);
    fail(container);
    expect(sources(container)).toEqual(['b', 'c', 'd', 'e']);
    fail(container);
    expect(sources(container)).toEqual(['c']);
  });

  it('gives the text the whole width once no cover is left', () => {
    const { container } = render(<CoverPoster lead="Lead" covers={['a']}>Name</CoverPoster>);
    const columns = () => container.querySelector('.grid')!.childElementCount;
    expect(columns()).toBe(2);
    fail(container);
    expect(columns()).toBe(1);
  });
});
