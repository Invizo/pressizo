import { LoadingState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { termsText as t } from "../../../lib/terms-text";

export default function CategoriesLoading() {
  return (
    <>
      <PageHeader title={t.title} />
      <LoadingState what="categories" />
    </>
  );
}
