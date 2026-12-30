import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router";
import { CreateProduct } from "./CreateProduct";
import { EditProduct } from "./EditProduct";

export function ProductFormPage() {
  const { productId } = useParams();
  return (
    <div className="space-y-6">
      <Link
        to="/stock"
        className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-5" aria-hidden /> Back to stock
      </Link>
      {productId ? (
        <EditProduct key={productId} productId={productId} />
      ) : (
        <CreateProduct />
      )}
    </div>
  );
}
