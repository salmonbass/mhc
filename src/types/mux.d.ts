declare module 'mux.js' {
  namespace mp4 {
    interface TransmuxerOptions {
      keepOriginalTimestamps?: boolean;
      remux?: boolean;
    }

    interface TransmuxedSegment {
      type: 'video' | 'audio' | 'combined';
      initSegment: Uint8Array;
      data: Uint8Array;
    }

    class Transmuxer {
      constructor(options?: TransmuxerOptions);
      on(event: 'data', listener: (segment: TransmuxedSegment) => void): this;
      on(event: 'done', listener: () => void): this;
      push(data: Uint8Array): void;
      flush(): void;
      dispose?(): void;
    }
  }

  const muxjs: {
    mp4: typeof mp4;
  };
  export = muxjs;
}
