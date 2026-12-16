import { renderPublicFee, renderPublicCategoryCount } from "./public-platform-info.js";

// Independent reads: category errors must not hide the configured commission.
void renderPublicFee();
void renderPublicCategoryCount();
