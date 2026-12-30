import type { CommandEntry } from './Types.ts';

const MAX_HISTORY = 60;

export class CommandHistory {
  private undoStack: CommandEntry[][] = [];
  private currentBatch: CommandEntry[] | null = null;

  beginBatch(): void {
    if (!this.currentBatch) {
      this.currentBatch = [];
    }
  }

  record(entry: CommandEntry): void {
    if (this.currentBatch) {
      this.currentBatch.push(entry);
    } else {
      this.push([entry]);
    }
  }

  endBatch(): void {
    if (this.currentBatch && this.currentBatch.length > 0) {
      this.push(this.currentBatch);
    }
    this.currentBatch = null;
  }

  private push(batch: CommandEntry[]): void {
    this.undoStack.push(batch);
    if (this.undoStack.length > MAX_HISTORY) {
      this.undoStack.shift();
    }
  }

  popUndo(): CommandEntry[] | null {
    return this.undoStack.pop() ?? null;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  clear(): void {
    this.undoStack = [];
    this.currentBatch = null;
  }
}
