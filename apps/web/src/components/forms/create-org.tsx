"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { PlusIcon } from "lucide-react";
import { toast } from "sonner";
import { createOrganizationAction } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function CreateOrgButton({ variant = "outline" }: { variant?: "outline" | "default" }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={variant} size="sm"><PlusIcon /> New organization</Button>
      </DialogTrigger>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const res = await createOrganizationAction(name);
              if (!res.ok) return void toast.error(res.error);
              setOpen(false);
              setName("");
              router.push(`/o/${res.data!.id}`);
            });
          }}
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>New organization</DialogTitle>
            <DialogDescription>An organization is a security boundary. Its members only see what belongs to it.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="org-name">Name</Label>
            <Input id="org-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. SovereignML" autoFocus required />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={pending || !name.trim()}>{pending ? "Creating…" : "Create"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
