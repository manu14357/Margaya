import { useTranslation } from "react-i18next";
import { OrderDocument } from "@/components/purchasing/public-order-page";
import { QuoteDocument } from "@/components/purchasing/public-quote-page";
import { PublicSupplierSourceProvider } from "@/hooks/queries/purchasing/use-public-supplier";
import {
  usePortalOrder,
  usePortalQuote,
  usePortalSignedIn,
  usePortalSource,
} from "@/hooks/queries/purchasing/use-supplier-portal-public";
import { PortalFrame } from "./portal-frame";
import { PdfButton } from "./portal-home";
import { PortalSignIn } from "./portal-sign-in";

// One order or request for quote, signed in. The page is the link page's
// document; only where its answers go differs. Another supplier's id, or
// one no longer shown, gets the link pages' "doesn't work" words.

export function PortalOrderPage({ orderId }: { orderId: string }) {
  const { signedIn, signedInNow } = usePortalSignedIn();
  if (!signedIn) return <PortalSignIn onSignedIn={signedInNow} />;
  return <PortalOrder orderId={orderId} />;
}

function PortalOrder({ orderId }: { orderId: string }) {
  const { t } = useTranslation();
  const order = usePortalOrder(orderId);
  const source = usePortalSource({ orderId });
  return (
    <PortalFrame
      signedIn
      back="orders"
      title={
        order.data &&
        `${t("purchasing:public.order.eyebrow")} ${order.data.number}`
      }
      query={{
        isPending: order.isPending,
        error: order.error,
        hasData: Boolean(order.data),
        refetch: () => void order.refetch(),
      }}
    >
      {order.data && (
        <PublicSupplierSourceProvider value={source}>
          <div className="flex justify-end">
            <PdfButton
              label={t("supplierPortal:documents.download")}
              document={{
                kind: "purchase_order",
                recordId: orderId,
                number: order.data.number,
                revision: order.data.revision,
              }}
            />
          </div>
          <OrderDocument
            token=""
            order={order.data}
            reload={() => order.refetch()}
          />
        </PublicSupplierSourceProvider>
      )}
    </PortalFrame>
  );
}

export function PortalQuotePage({ quoteId }: { quoteId: string }) {
  const { signedIn, signedInNow } = usePortalSignedIn();
  if (!signedIn) return <PortalSignIn onSignedIn={signedInNow} />;
  return <PortalQuote quoteId={quoteId} />;
}

function PortalQuote({ quoteId }: { quoteId: string }) {
  const { t } = useTranslation();
  const quote = usePortalQuote(quoteId);
  const source = usePortalSource({ quoteId });
  return (
    <PortalFrame
      signedIn
      back="quotes"
      title={
        quote.data &&
        `${t("purchasing:public.quote.eyebrow")} ${quote.data.number}`
      }
      query={{
        isPending: quote.isPending,
        error: quote.error,
        hasData: Boolean(quote.data),
        refetch: () => void quote.refetch(),
      }}
    >
      {quote.data && (
        <PublicSupplierSourceProvider value={source}>
          <div className="flex justify-end">
            <PdfButton
              label={t("supplierPortal:documents.download")}
              document={{
                kind: "request_for_quote",
                recordId: quoteId,
                number: quote.data.number,
                revision: null,
              }}
            />
          </div>
          <QuoteDocument
            token=""
            quote={quote.data}
            reload={() => quote.refetch()}
          />
        </PublicSupplierSourceProvider>
      )}
    </PortalFrame>
  );
}
