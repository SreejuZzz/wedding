import { describe, expect, it } from "vitest";
import { flatten } from "../../web/src/ui/flatten";

describe("the lens copy's flattened transforms", () => {
  it("leaves 2-D transforms alone", () => {
    expect(flatten("translate(3px, 4px) scale(1.2)")).toBe("translate(3px, 4px) scale(1.2)");
  });
  it("turns 3-D ones into how they look head-on, so the copy never needs a layer", () => {
    expect(flatten("translate3d(10px, -2.5px, 0px) scale(1)")).toBe("translate(10px, -2.5px) scale(1)");
    expect(flatten("perspective(800px) rotateY(60deg)")).toBe("scaleX(0.5000)");
    expect(flatten("rotateX(0deg) rotateZ(5deg)")).toBe("scaleY(1.0000) rotate(5deg)");
  });
});
