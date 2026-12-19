import { CurriculumImporter } from "./curriculum-importer";

export const metadata = { title: "Import a curriculum" };

/**
 * Teacher-only. The importer shows a restricted state to anyone else, and
 * every endpoint it calls re-checks the teacher's membership server-side.
 */
export default function CurriculumPage({ params }: { params: { id: string } }) {
  return <CurriculumImporter classId={params.id} />;
}
