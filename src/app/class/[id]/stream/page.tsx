"use client";

import { useCallback, useEffect, useState } from "react";
import { Megaphone, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Avatar, AvatarImage, AvatarFallback, initials } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { timeAgo } from "@/lib/utils";

type Post = {
  id: string;
  title: string;
  content: string | null;
  type: string;
  updatedAt: string;
  publishedAt: string;
  author: { name: string | null; image: string | null };
  _count: { comments: number };
};

export default function StreamPage({ params }: { params: { id: string } }) {
  const [posts, setPosts] = useState<Post[]>([]);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [isTeacher, setIsTeacher] = useState(false);

  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Post[]>([]);
  const [moreDrafts, setMoreDrafts] = useState<string | null>(null);

  const loadDrafts = useCallback(
    async (cursor?: string) => {
      const query = "drafts=only&limit=50" + (cursor ? `&cursor=${cursor}` : "");
      const res = await fetch(`/api/classes/${params.id}/stream?${query}`).catch(() => null);
      if (!res?.ok) return;
      const d = await res.json();
      setDrafts((prev) => (cursor ? [...prev, ...d.posts] : d.posts));
      setMoreDrafts(d.nextCursor);
    },
    [params.id]
  );

  const load = useCallback(() => {
    fetch(`/api/classes/${params.id}/stream`)
      .then((r) => r.json())
      .then((d) => setPosts(d.posts ?? []));
    fetch(`/api/classes/${params.id}`)
      .then((r) => r.json())
      .then((d) =>
        setIsTeacher(d.membership?.role === "OWNER" || d.membership?.role === "TEACHER")
      );
  }, [params.id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (isTeacher) loadDrafts();
  }, [isTeacher, loadDrafts]);

  async function postAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    await fetch(`/api/classes/${params.id}/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, content, publish: true }),
    });
    setTitle("");
    setContent("");
    load();
  }

  async function release(post: Post) {
    if (!window.confirm("Post this announcement and notify the class?")) return;
    const res = await fetch(`/api/classes/${params.id}/stream/${post.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ publish: true, updatedAt: post.updatedAt }),
    }).catch(() => null);
    setError(res?.ok ? "" : "This announcement was not posted. Check the latest version and try again.");
    load();
    loadDrafts();
  }

  return (
    <div className="space-y-6">
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {isTeacher && (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <p className="eyebrow">Share an announcement</p>
            <form onSubmit={postAnnouncement} className="space-y-3">
              <Input
                placeholder="Title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
              <Textarea
                placeholder="Share something with your class…"
                value={content}
                onChange={(e) => setContent(e.target.value)}
              />
              <Button type="submit">Post</Button>
            </form>
          </CardContent>
        </Card>
      )}

      {isTeacher && drafts.length > 0 && (
        <section aria-labelledby="hidden-posts">
          <h2 id="hidden-posts" className="mb-2 text-sm font-semibold">
            Hidden from students
          </h2>
          <Card>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {drafts.map((post) => (
                <li key={post.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium">{post.title}</p>
                    {post.content && post.content !== post.title && (
                      <details className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                        <summary className="cursor-pointer text-xs text-teal-700 dark:text-teal-400">Read all</summary>
                        <p className="mt-1 whitespace-pre-wrap break-words">{post.content}</p>
                      </details>
                    )}
                  </div>
                  {post.type === "ANNOUNCEMENT" && (
                    <Button size="sm" variant="outline" onClick={() => release(post)}>
                      Post to class
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
          {moreDrafts && (
            <Button size="sm" variant="ghost" className="mt-2" onClick={() => loadDrafts(moreDrafts)}>
              Show more
            </Button>
          )}
        </section>
      )}

      {posts.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="Nothing posted yet"
          description={
            isTeacher
              ? "Share your first announcement and it will appear here for the class."
              : "When your teacher posts an announcement, it will show up here."
          }
        />
      ) : (
        <ul className="space-y-4" aria-label="Class stream">
          {posts.map((post) => (
            <li key={post.id}>
              <Card className="group relative overflow-hidden transition-shadow hover:shadow-lifted">
                {/* Editorial accent rail. */}
                <span
                  aria-hidden
                  className="absolute inset-y-0 left-0 w-1 bg-brand-gradient opacity-70"
                />
                <CardContent className="pt-6">
                  <div className="flex items-center gap-3">
                    <Avatar>
                      {post.author.image && (
                        <AvatarImage
                          src={post.author.image}
                          alt={post.author.name ?? ""}
                        />
                      )}
                      <AvatarFallback>
                        {initials(post.author.name ?? "Teacher")}
                      </AvatarFallback>
                    </Avatar>
                    <div className="leading-tight">
                      <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                        {post.author.name ?? "Teacher"}
                      </p>
                      <p className="text-xs text-slate-500">
                        {timeAgo(post.publishedAt)}
                      </p>
                    </div>
                  </div>
                  <h3 className="mt-4 font-display text-xl font-semibold tracking-tight">
                    {post.title}
                  </h3>
                  {post.content && (
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                      {post.content}
                    </p>
                  )}
                  {post._count.comments > 0 && (
                    <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                      <Badge variant="neutral">
                        <MessageSquare className="h-3 w-3" aria-hidden />
                        {post._count.comments} comment
                        {post._count.comments === 1 ? "" : "s"}
                      </Badge>
                    </div>
                  )}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
