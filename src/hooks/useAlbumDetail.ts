import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { AlbumRecord } from '../types/library';

/** The open album page of the library, and the way back to where the list was scrolled. */
export function useAlbumDetail(mainContentRef: React.RefObject<HTMLElement | null>) {
  const [selectedAlbumDetail, setSelectedAlbumDetail] = useState<AlbumRecord | null>(null);
  const albumListScrollPosRef = useRef<number>(0);
  const isRestoringAlbumScrollRef = useRef<boolean>(false);

  /** `listScrollTop` is where "Back" returns to; leave it out when opening from the album list. */
  const handleOpenAlbumDetail = useCallback((album: AlbumRecord, listScrollTop?: number) => {
    if (mainContentRef.current) {
      albumListScrollPosRef.current = listScrollTop ?? mainContentRef.current.scrollTop;
    }
    setSelectedAlbumDetail(album);
    if (mainContentRef.current) {
      mainContentRef.current.scrollTop = 0;
    }
  }, [mainContentRef]);

  const handleBackFromAlbumDetail = useCallback(() => {
    isRestoringAlbumScrollRef.current = true;
    setSelectedAlbumDetail(null);
  }, []);

  useLayoutEffect(() => {
    if (!selectedAlbumDetail && isRestoringAlbumScrollRef.current) {
      isRestoringAlbumScrollRef.current = false;
      const targetScroll = albumListScrollPosRef.current;
      if (mainContentRef.current) {
        mainContentRef.current.scrollTop = targetScroll;
      }
      const frameId = requestAnimationFrame(() => {
        if (mainContentRef.current && Math.abs(mainContentRef.current.scrollTop - targetScroll) > 1) {
          mainContentRef.current.scrollTop = targetScroll;
        }
      });
      return () => cancelAnimationFrame(frameId);
    }
  }, [mainContentRef, selectedAlbumDetail]);

  return { selectedAlbumDetail, setSelectedAlbumDetail, handleOpenAlbumDetail, handleBackFromAlbumDetail };
}
