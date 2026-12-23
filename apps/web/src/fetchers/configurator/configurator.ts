import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// The configurator and engineering routes (/configurator): configurable
// items and their rules, configured work orders and quote lines, material
// properties, the engineering BOM, compliance and formulas. Writes answer
// with the fresh state of what they changed.

type Api = (typeof client)["configurator"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.configurator;
type ItemRoute = Api["item"][":itemId"];
type WorkspaceRoute = Api[":workspaceId"];

export type ConfiguratorFamilyList = InferResponseType<
  WorkspaceRoute["families"]["$get"],
  200
>;
export type ConfiguratorFamily = InferResponseType<ItemRoute["$get"], 200>;
export type ConfiguratorParameter = ConfiguratorFamily["parameters"][number];
export type ConfiguratorRule = ConfiguratorFamily["rules"][number];
export type ConfiguratorGroup = ConfiguratorFamily["groups"][number];
export type ConfiguratorPreview = InferResponseType<
  ItemRoute["preview"]["$post"],
  200
>;
export type ItemConfiguration = InferResponseType<
  WorkspaceRoute["configurations"][":configurationId"]["$get"],
  200
>;
export type QuoteLineConfigured = InferResponseType<
  WorkspaceRoute["quotes"][":quoteId"]["lines"][":lineId"]["configuration"]["$post"],
  200
>;
export type ParameterInput = InferRequestType<
  ItemRoute["parameters"]["$put"]
>["json"];
export type RuleInput = InferRequestType<ItemRoute["rules"]["$put"]>["json"];
export type GroupInput = InferRequestType<ItemRoute["groups"]["$put"]>["json"];
export type Answers = InferRequestType<
  ItemRoute["preview"]["$post"]
>["json"]["answers"];

export type MaterialPropertyList = InferResponseType<
  WorkspaceRoute["materials"]["$get"],
  200
>;
export type MaterialProperty = MaterialPropertyList[number];
export type PropertyInput = InferRequestType<
  WorkspaceRoute["materials"]["$put"]
>["json"];
export type EngineeringSettings = InferResponseType<
  WorkspaceRoute["settings"]["$get"],
  200
>;
export type ItemMaterial = InferResponseType<
  ItemRoute["material"]["$get"],
  200
>;
export type MaterialChoice = InferRequestType<
  ItemRoute["material"]["$put"]
>["json"];
export type MaterialItemInput = InferRequestType<
  WorkspaceRoute["material-items"]["$post"]
>["json"];

export type EngineeringBom = InferResponseType<ItemRoute["ebom"]["$get"], 200>;
export type EngineeringBomLine = EngineeringBom["lines"][number];
export type EngineeringBomCompareRow = EngineeringBom["compare"][number];
export type EbomLineInput = InferRequestType<
  ItemRoute["ebom"]["lines"]["$post"]
>["json"];
export type EbomLinePatch = InferRequestType<
  ItemRoute["ebom"]["lines"][":lineId"]["$patch"]
>["json"];
export type EbomReviewList = InferResponseType<
  WorkspaceRoute["ebom-reviews"]["$get"],
  200
>;

export type SubstanceList = InferResponseType<
  WorkspaceRoute["substances"]["$get"],
  200
>;
export type Substance = SubstanceList[number];
export type SubstanceInput = InferRequestType<
  WorkspaceRoute["substances"]["$put"]
>["json"];
export type DeclarationList = InferResponseType<
  ItemRoute["declarations"]["$get"],
  200
>;
export type Declaration = DeclarationList[number];
export type DeclarationInput = InferRequestType<
  WorkspaceRoute["declarations"]["$put"]
>["json"];
export type ComplianceReport = InferResponseType<
  ItemRoute["compliance"]["$get"],
  200
>;

export type ItemFormula = InferResponseType<ItemRoute["formula"]["$get"], 200>;
export type FormulaOutputInput = InferRequestType<
  ItemRoute["formula"]["outputs"]["$put"]
>["json"];
export type WorkOrderOutputList = InferResponseType<
  WorkspaceRoute["orders"][":orderId"]["outputs"]["$get"],
  200
>;
export type WorkOrderOutput = WorkOrderOutputList[number];
export type ReceiveOutputInput = InferRequestType<
  WorkspaceRoute["orders"][":orderId"]["outputs"][":outputId"]["receive"]["$post"]
>["json"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

const item = (itemId: string) => ({ param: { itemId } });
const space = (workspaceId: string) => ({ param: { workspaceId } });

// --- configurable items -------------------------------------------------------

export async function listFamilies(workspaceId: string) {
  return json<ConfiguratorFamilyList>(
    await api()[":workspaceId"].families.$get(space(workspaceId)),
  );
}

export async function getFamily(itemId: string) {
  return json<ConfiguratorFamily>(
    await api().item[":itemId"].$get(item(itemId)),
  );
}

export async function makeConfigurable(itemId: string) {
  return json<ConfiguratorFamily>(
    await api().item[":itemId"].$post(item(itemId)),
  );
}

export async function stopConfiguring(itemId: string) {
  return json<ConfiguratorFamily>(
    await api().item[":itemId"].$delete(item(itemId)),
  );
}

export async function saveGroup(itemId: string, input: GroupInput) {
  return json<ConfiguratorFamily>(
    await api().item[":itemId"].groups.$put({ ...item(itemId), json: input }),
  );
}

export async function deleteGroup(itemId: string, groupId: string) {
  return json<ConfiguratorFamily>(
    await api().item[":itemId"].groups[":groupId"].$delete({
      param: { itemId, groupId },
    }),
  );
}

export async function saveParameter(itemId: string, input: ParameterInput) {
  return json<ConfiguratorFamily>(
    await api().item[":itemId"].parameters.$put({
      ...item(itemId),
      json: input,
    }),
  );
}

export async function deleteParameter(itemId: string, parameterId: string) {
  return json<ConfiguratorFamily>(
    await api().item[":itemId"].parameters[":parameterId"].$delete({
      param: { itemId, parameterId },
    }),
  );
}

export async function saveRule(itemId: string, input: RuleInput) {
  return json<ConfiguratorFamily>(
    await api().item[":itemId"].rules.$put({ ...item(itemId), json: input }),
  );
}

export async function deleteRule(itemId: string, ruleId: string) {
  return json<ConfiguratorFamily>(
    await api().item[":itemId"].rules[":ruleId"].$delete({
      param: { itemId, ruleId },
    }),
  );
}

export async function previewConfiguration(itemId: string, answers: Answers) {
  return json<ConfiguratorPreview>(
    await api().item[":itemId"].preview.$post({
      ...item(itemId),
      json: { answers },
    }),
  );
}

// --- configured work orders and quote lines ---------------------------------

const order = (workspaceId: string, orderId: string) => ({
  param: { workspaceId, orderId },
});

export async function getOrderConfiguration(
  workspaceId: string,
  orderId: string,
) {
  return json<ItemConfiguration | null>(
    await api()[":workspaceId"].orders[":orderId"].configuration.$get(
      order(workspaceId, orderId),
    ),
  );
}

export async function configureOrder(
  workspaceId: string,
  orderId: string,
  answers: Answers,
) {
  return json<ItemConfiguration>(
    await api()[":workspaceId"].orders[":orderId"].configuration.$post({
      ...order(workspaceId, orderId),
      json: { answers },
    }),
  );
}

export async function clearOrderConfiguration(
  workspaceId: string,
  orderId: string,
) {
  return json<{ ok: true }>(
    await api()[":workspaceId"].orders[":orderId"].configuration.$delete(
      order(workspaceId, orderId),
    ),
  );
}

export async function getQuoteConfigurations(
  workspaceId: string,
  quoteId: string,
) {
  return json<Record<string, ItemConfiguration>>(
    await api()[":workspaceId"].quotes[":quoteId"].configurations.$get({
      param: { workspaceId, quoteId },
    }),
  );
}

export async function getSalesOrderConfigurations(
  workspaceId: string,
  orderId: string,
) {
  return json<Record<string, ItemConfiguration>>(
    await api()[":workspaceId"]["sales-orders"][":orderId"].configurations.$get(
      order(workspaceId, orderId),
    ),
  );
}

export async function configureQuoteLine(
  workspaceId: string,
  quoteId: string,
  lineId: string,
  answers: Answers,
  acknowledgedWarnings?: string[],
) {
  return json<QuoteLineConfigured>(
    await api()[":workspaceId"].quotes[":quoteId"].lines[
      ":lineId"
    ].configuration.$post({
      param: { workspaceId, quoteId, lineId },
      json: { answers, acknowledgedWarnings },
    }),
  );
}

// --- materials ----------------------------------------------------------------

export async function listMaterialProperties(workspaceId: string) {
  return json<MaterialPropertyList>(
    await api()[":workspaceId"].materials.$get(space(workspaceId)),
  );
}

export async function saveMaterialProperty(
  workspaceId: string,
  input: PropertyInput,
) {
  return json<MaterialPropertyList>(
    await api()[":workspaceId"].materials.$put({
      ...space(workspaceId),
      json: input,
    }),
  );
}

export async function deleteMaterialProperty(
  workspaceId: string,
  propertyId: string,
) {
  return json<MaterialPropertyList>(
    await api()[":workspaceId"].materials[":propertyId"].$delete({
      param: { workspaceId, propertyId },
    }),
  );
}

export async function getEngineeringSettings(workspaceId: string) {
  return json<EngineeringSettings>(
    await api()[":workspaceId"].settings.$get(space(workspaceId)),
  );
}

export async function updateEngineeringSettings(
  workspaceId: string,
  materialNumberPattern: string | null,
) {
  return json<EngineeringSettings>(
    await api()[":workspaceId"].settings.$patch({
      ...space(workspaceId),
      json: { materialNumberPattern },
    }),
  );
}

export async function getItemMaterial(itemId: string) {
  return json<ItemMaterial>(
    await api().item[":itemId"].material.$get(item(itemId)),
  );
}

export async function setItemMaterial(itemId: string, choice: MaterialChoice) {
  return json<ItemMaterial>(
    await api().item[":itemId"].material.$put({
      ...item(itemId),
      json: choice,
    }),
  );
}

export async function createMaterialItem(
  workspaceId: string,
  input: MaterialItemInput,
) {
  return json<{ id: string; number: string; name: string }>(
    await api()[":workspaceId"]["material-items"].$post({
      ...space(workspaceId),
      json: input,
    }),
  );
}

// --- engineering BOM ------------------------------------------------------------

export async function getEbom(itemId: string) {
  return json<EngineeringBom>(
    await api().item[":itemId"].ebom.$get(item(itemId)),
  );
}

export async function addEbomLine(itemId: string, input: EbomLineInput) {
  return json<EngineeringBom>(
    await api().item[":itemId"].ebom.lines.$post({
      ...item(itemId),
      json: input,
    }),
  );
}

export async function updateEbomLine(
  itemId: string,
  lineId: string,
  input: EbomLinePatch,
) {
  return json<EngineeringBom>(
    await api().item[":itemId"].ebom.lines[":lineId"].$patch({
      param: { itemId, lineId },
      json: input,
    }),
  );
}

export async function deleteEbomLine(itemId: string, lineId: string) {
  return json<EngineeringBom>(
    await api().item[":itemId"].ebom.lines[":lineId"].$delete({
      param: { itemId, lineId },
    }),
  );
}

export async function startEbomFromMethod(itemId: string) {
  return json<EngineeringBom>(
    await api().item[":itemId"].ebom["from-method"].$post(item(itemId)),
  );
}

export async function buildMbom(
  itemId: string,
  acknowledgedWarnings?: string[],
) {
  return json<{ methodId: string; version: number }>(
    await api().item[":itemId"].ebom.build.$post({
      ...item(itemId),
      json: { acknowledgedWarnings },
    }),
  );
}

export async function markMbomReviewed(itemId: string) {
  return json<EngineeringBom>(
    await api().item[":itemId"].ebom.reviewed.$post(item(itemId)),
  );
}

export async function listEbomReviews(workspaceId: string) {
  return json<EbomReviewList>(
    await api()[":workspaceId"]["ebom-reviews"].$get(space(workspaceId)),
  );
}

// --- compliance -----------------------------------------------------------------

export async function listSubstances(workspaceId: string) {
  return json<SubstanceList>(
    await api()[":workspaceId"].substances.$get(space(workspaceId)),
  );
}

export async function saveSubstance(
  workspaceId: string,
  input: SubstanceInput,
) {
  return json<SubstanceList>(
    await api()[":workspaceId"].substances.$put({
      ...space(workspaceId),
      json: input,
    }),
  );
}

export async function deleteSubstance(
  workspaceId: string,
  substanceId: string,
) {
  return json<SubstanceList>(
    await api()[":workspaceId"].substances[":substanceId"].$delete({
      param: { workspaceId, substanceId },
    }),
  );
}

export async function listItemDeclarations(itemId: string) {
  return json<DeclarationList>(
    await api().item[":itemId"].declarations.$get(item(itemId)),
  );
}

export async function saveDeclaration(
  workspaceId: string,
  input: DeclarationInput,
) {
  return json<{ id: string }>(
    await api()[":workspaceId"].declarations.$put({
      ...space(workspaceId),
      json: input,
    }),
  );
}

export async function deleteDeclaration(
  workspaceId: string,
  declarationId: string,
) {
  return json<{ ok: true }>(
    await api()[":workspaceId"].declarations[":declarationId"].$delete({
      param: { workspaceId, declarationId },
    }),
  );
}

export async function getComplianceReport(itemId: string) {
  return json<ComplianceReport>(
    await api().item[":itemId"].compliance.$get(item(itemId)),
  );
}

export async function downloadComplianceReport(itemId: string) {
  const response = await api().item[":itemId"].compliance.export.$get(
    item(itemId),
  );
  if (!response.ok) throw new HttpError(response.status, await response.text());
  return {
    blob: await response.blob(),
    fileName: fileNameFromDisposition(
      response.headers.get("content-disposition"),
      "compliance.csv",
    ),
  };
}

// --- formulas and outputs -------------------------------------------------------

export async function getFormula(itemId: string, quantity?: string) {
  return json<ItemFormula>(
    await api().item[":itemId"].formula.$get({
      ...item(itemId),
      query: quantity ? { quantity } : {},
    }),
  );
}

export async function setFormula(itemId: string, batchSize: string) {
  return json<ItemFormula>(
    await api().item[":itemId"].formula.$put({
      ...item(itemId),
      json: { batchSize },
    }),
  );
}

export async function clearFormula(itemId: string) {
  return json<ItemFormula>(
    await api().item[":itemId"].formula.$delete(item(itemId)),
  );
}

export async function saveFormulaOutput(
  itemId: string,
  input: FormulaOutputInput,
) {
  return json<ItemFormula>(
    await api().item[":itemId"].formula.outputs.$put({
      ...item(itemId),
      json: input,
    }),
  );
}

export async function deleteFormulaOutput(itemId: string, outputId: string) {
  return json<ItemFormula>(
    await api().item[":itemId"].formula.outputs[":outputId"].$delete({
      param: { itemId, outputId },
    }),
  );
}

export async function listOrderOutputs(workspaceId: string, orderId: string) {
  return json<WorkOrderOutputList>(
    await api()[":workspaceId"].orders[":orderId"].outputs.$get(
      order(workspaceId, orderId),
    ),
  );
}

export async function receiveOrderOutput(
  workspaceId: string,
  orderId: string,
  outputId: string,
  input: ReceiveOutputInput,
) {
  return json<WorkOrderOutputList>(
    await api()[":workspaceId"].orders[":orderId"].outputs[
      ":outputId"
    ].receive.$post({
      param: { workspaceId, orderId, outputId },
      json: input,
    }),
  );
}
