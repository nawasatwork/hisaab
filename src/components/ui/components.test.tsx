// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Amount } from "./amount";
import { AvatarStack, describeGroup, initialsOf, tintFor } from "./avatar-stack";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { Input } from "./input";

describe("Button", () => {
  it("is a non-submitting button by default", () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("type", "button");
  });

  it("blocks presses and reports busy while loading", () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Save" });
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button).toHaveProperty("disabled", true);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("vibrates on press only when asked", () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true });
    render(
      <>
        <Button haptic>Haptic</Button>
        <Button>Quiet</Button>
      </>,
    );
    fireEvent.pointerDown(screen.getByRole("button", { name: "Quiet" }));
    expect(vibrate).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Haptic" }));
    expect(vibrate).toHaveBeenCalledWith(8);
  });
});

describe("Input", () => {
  it("is labelled, and ties error and hint to the field", () => {
    render(<Input label="Amount" hint="Split 4 ways" error="Enter an amount" />);
    const input = screen.getByLabelText("Amount");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const described = input.getAttribute("aria-describedby")!.split(" ");
    const texts = described.map((id) => document.getElementById(id)?.textContent);
    expect(texts).toEqual(["Enter an amount", "Split 4 ways"]);
  });

  it("is not marked invalid without an error", () => {
    render(<Input label="Note" />);
    const input = screen.getByLabelText("Note");
    expect(input.hasAttribute("aria-invalid")).toBe(false);
    expect(input.hasAttribute("aria-describedby")).toBe(false);
  });
});

describe("Amount", () => {
  it("gives screen readers the plain formatted value, once", () => {
    const { container } = render(<Amount paisa={-1_234_550} signed />);
    // Exactly one accessible copy; the rolling digit strips are hidden.
    expect(screen.getAllByText("−Rs 12,345.50")).toHaveLength(1);
    const hidden = container.querySelector("[aria-hidden]");
    expect(hidden?.textContent).toContain("Rs");
  });

  it("is a polite live region only when asked to announce", () => {
    const { container, rerender } = render(<Amount paisa={100} />);
    expect(container.firstElementChild!.hasAttribute("aria-live")).toBe(false);
    rerender(<Amount paisa={100} announce />);
    expect(container.firstElementChild!.getAttribute("aria-live")).toBe("polite");
  });
});

describe("AvatarStack", () => {
  it("names the whole group for assistive tech", () => {
    render(<AvatarStack names={["Ayesha Khan", "Bilal Ahmed", "Hamza Raza"]} max={2} />);
    expect(screen.getByRole("img", { name: "Ayesha Khan, Bilal Ahmed and 1 other" })).toBeTruthy();
  });

  it("describes groups in plain English", () => {
    expect(describeGroup([], 3)).toBe("No members");
    expect(describeGroup(["Ayesha"], 3)).toBe("Ayesha");
    expect(describeGroup(["Ayesha", "Bilal"], 3)).toBe("Ayesha and Bilal");
    expect(describeGroup(["A", "B", "C", "D", "E"], 2)).toBe("A, B and 3 others");
  });

  it("derives initials and stable tints", () => {
    expect(initialsOf("ayesha khan")).toBe("AK");
    expect(initialsOf("  Bilal  ")).toBe("B");
    expect(initialsOf("Zainab bint Ali")).toBe("ZA");
    expect(initialsOf("")).toBe("?");
    expect(tintFor("Ayesha Khan")).toBe(tintFor("Ayesha Khan"));
  });
});

describe("EmptyState", () => {
  it("renders a heading, body and the action", () => {
    render(
      <EmptyState title="No groups yet" body="Make one." action={<Button>New group</Button>} />,
    );
    expect(screen.getByRole("heading", { name: "No groups yet" })).toBeTruthy();
    expect(screen.getByText("Make one.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New group" })).toBeTruthy();
  });
});
