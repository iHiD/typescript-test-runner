import * as Interop from "./interop.ts";

export function move(): void {
  Interop.exec("move");
}

export function turnLeft(): void {
  Interop.exec("turn_left");
}

export function canMove(): boolean {
  return Interop.exec("can_move") === "true";
}
