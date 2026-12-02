import { chunk, map, reduce, values } from "lodash";
import { createSelector } from "reselect";

import {
    DISABLE_COLOR,
    DOWNLOAD_CONFIG_TYPE_PROTEIN,
    DOWNLOAD_CONFIG_TYPE_SELECTION_SET,
    OFF_COLOR,
} from "../../constants/index";
import { getLabelsPerCell, getPerCellDataForPlot } from "../../state/metadata/selectors";
import {
    MappingOfMeasuredValuesArrays,
    MeasuredFeatureDef,
    MeasuredFeaturesOption,
} from "../../state/metadata/types";
import {
    MISSING_CATEGORY_COLOR,
    MISSING_CATEGORY_KEY,
    MISSING_CATEGORY_LABEL,
} from "../../state/selection/constants";
import {
    getApplyColorToSelections,
    getColorBySelection,
    getDownloadConfig,
    getDownloadRoot,
    getSelectedGroupKeys,
    getSelectedGroups,
    getSelectedSetTotals,
    getSelectionSetColors,
    getGroupByFeatureOptionsAsList,
    getGroupByCategory,
    getCategoryGroupColorsAndNames,
    getGroupByFeatureDef,
    getGroupingCategoryNamesAsArray,
    getYValues,
    getXValues,
    getColorOverrides,
    getGroupByFilter,
} from "../../state/selection/selectors";
import {
    ColorForPlot,
    DiscreteFilterData,
    LassoOrBoxSelectPointData,
} from "../../state/selection/types";
import { convertSingleImageIdToDownloadId } from "../../state/util";

import { PanelData } from "./types";

export const getDisplayableGroups = createSelector(
    [getXValues, getYValues, getGroupingCategoryNamesAsArray],
    (xValues, yValues, categoryNames): string[] => {
        // Could memoize this if performance becomes an issue
        const displayable = new Set<string>();
        for (let i = 0; i < xValues.length; i++) {
            if (xValues[i] !== null && yValues[i] !== null) {
                displayable.add(categoryNames[i]);
            }
        }
        return [...displayable];
    }
);

export const getGroupByTitle = createSelector(
    [getGroupByFeatureDef],
    (groupByFeatureDef: MeasuredFeatureDef): string => {
        return groupByFeatureDef.displayName;
    }
);

export const disambiguateCategoryNames = (options: MeasuredFeaturesOption[]): string[] => {
    const nameCounts = new Map<string, number>();
    for (const option of options) {
        nameCounts.set(option.name, (nameCounts.get(option.name) ?? 0) + 1);
    }
    return options.map((option) => {
        if ((nameCounts.get(option.name) ?? 0) > 1) {
            return `${option.name} (${option.key || ""})`;
        }
        return option.name;
    });
};

export const getLegendColors = createSelector(
    [
        getCategoryGroupColorsAndNames,
        getGroupByCategory,
        getColorBySelection,
        getPerCellDataForPlot,
    ],
    (colorsAndNames, categoryToGroupBy, categoryToColorBy, measuredData): ColorForPlot[] => {
        // if color by and group by are the same, the legend
        // is redundant
        if (categoryToColorBy === categoryToGroupBy) {
            return [];
        }
        // getCategoryGroupColorsAndNames always appends an N/A entry last, for cells
        // with no color-by value. Only keep it if at least one cell's value doesn't
        // belong to any category. Each category's `key` is the numeric value cells
        // in that category have in the feature data.
        const categories = colorsAndNames.slice(0, -1);
        const categoryValues = new Set(categories.map((category) => category.key));
        const colorByValues = measuredData.values[categoryToColorBy] ?? [];
        const hasMissing = colorByValues.some(
            (value) => value === null || !categoryValues.has(value)
        );
        return hasMissing ? colorsAndNames : categories;
    }
);

const getColorForCategory = (
    showGroupByColors: boolean,
    isExcluded: boolean,
    isDisabled: boolean,
    categoryColor: string,
    overrideColor: string | undefined
) => {
    if (isDisabled) {
        return DISABLE_COLOR;
    } else if (isExcluded) {
        return OFF_COLOR;
    } else if (showGroupByColors) {
        if (overrideColor) {
            return overrideColor;
        }
        return categoryColor;
    } else {
        return DISABLE_COLOR;
    }
};

export const getInteractivePanelData = createSelector(
    [
        getGroupByCategory,
        getColorBySelection,
        getGroupByFeatureOptionsAsList,
        getGroupByFilter,
        getDisplayableGroups,
        getGroupingCategoryNamesAsArray,
        getColorOverrides,
    ],
    (
        categoryToGroupBy: keyof MappingOfMeasuredValuesArrays,
        categoryToColorBy: keyof MappingOfMeasuredValuesArrays,
        categories: MeasuredFeaturesOption[],
        groupByFilter: DiscreteFilterData | undefined,
        displayableGroups: string[],
        categoryNamesArray: string[],
        colorOverrides: (string | undefined)[]
    ): PanelData[] => {
        const displayable = new Set(displayableGroups);

        // Calculate actual counts from the data
        const countsByCategory: { [key: string]: number } = reduce(
            categoryNamesArray,
            (acc, categoryName) => {
                acc[categoryName] = (acc[categoryName] || 0) + 1;
                return acc;
            },
            {} as { [key: string]: number }
        );

        if (countsByCategory[MISSING_CATEGORY_KEY] > 0) {
            // Some data points have no data for this category. Modify categories
            // to include an N/A entry.
            categories = [
                ...categories,
                {
                    color: MISSING_CATEGORY_COLOR,
                    name: MISSING_CATEGORY_LABEL,
                    key: MISSING_CATEGORY_KEY,
                },
            ];
        }

        const names = disambiguateCategoryNames(categories);
        return map(categories, (category: MeasuredFeaturesOption, index: number) => {
            const id = category.key ?? category.name;
            const total: number = countsByCategory[id] || category.count || 0;
            const disabled = !displayable.has(id);
            const isExcluded = groupByFilter?.excludedValues.has(id) ?? false;
            const color = getColorForCategory(
                categoryToColorBy === categoryToGroupBy,
                isExcluded,
                disabled,
                category.color,
                colorOverrides[index]
            );
            return {
                checked: !isExcluded,
                color: color,
                id: id,
                name: names[index],
                disabled: disabled,
                total,
            };
        });
    }
);

export const getCheckAllCheckboxIsIntermediate = createSelector(
    [getInteractivePanelData],
    (panelData: PanelData[]): boolean => {
        const checkedCount = panelData.filter((row) => row.checked).length;
        return checkedCount > 0 && checkedCount < panelData.length;
    }
);

export const getSelectionPanelData = createSelector(
    [getApplyColorToSelections, getSelectionSetColors, getSelectedGroupKeys, getSelectedSetTotals],
    (
        applyColorToSelections,
        selectedSetColors,
        selectedSetNames,
        selectedSetTotals
    ): PanelData[] => {
        return map(selectedSetNames, (name, index) => {
            const color = applyColorToSelections ? values(selectedSetColors)[index] : DISABLE_COLOR;
            const displayName = Number(name) ? index : name;
            return {
                color,
                id: name.toString(),
                name: displayName.toString(),
                total: selectedSetTotals[index],
            };
        });
    }
);

export const getListOfCellIdsByDownloadConfig = createSelector(
    [getLabelsPerCell, getGroupingCategoryNamesAsArray, getDownloadConfig, getSelectedGroups],
    (labelsPerCell, namePerCell: string[], downloadConfig, selectedGroups): string[] => {
        const returnArray: string[] = [];
        if (downloadConfig.type === DOWNLOAD_CONFIG_TYPE_PROTEIN) {
            return reduce(
                namePerCell,
                (acc, categoryName: string, index) => {
                    if (categoryName === downloadConfig.key) {
                        acc.push(convertSingleImageIdToDownloadId(labelsPerCell.cellIds[index]));
                    }
                    return acc;
                },
                returnArray
            );
        } else if (downloadConfig.type === DOWNLOAD_CONFIG_TYPE_SELECTION_SET) {
            const selectedCells = selectedGroups[downloadConfig.key];
            return selectedCells.map((point: LassoOrBoxSelectPointData) =>
                convertSingleImageIdToDownloadId(point.cellId)
            );
        }
        return returnArray;
    }
);

export const createUrlFromListOfIds = createSelector(
    [getDownloadRoot, getListOfCellIdsByDownloadConfig],
    (downloadRoot: string, cellIdsToDownload): string[] => {
        if (downloadRoot === "") {
            return [];
        }
        const chunkSize = 300;
        const chunksOfIds = chunk(cellIdsToDownload, chunkSize);
        return map(
            chunksOfIds,
            (listOfIds) => `${downloadRoot}${map(listOfIds, (cellId) => `&id=${cellId}`).join("")}`
        );
    }
);
